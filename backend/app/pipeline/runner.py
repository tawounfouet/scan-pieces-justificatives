"""The extraction pipeline, run by the worker for each submitted document (9 steps)."""

import json
import logging
import time
from datetime import UTC, date, datetime
from decimal import Decimal
from functools import lru_cache

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..canonical import CanonicalDocument, Check, ExtractionInfo, Governance, LinkRef, SourceInfo
from ..config import Settings, get_settings
from ..families import FAMILIES, Family, family_def
from ..integrations.distribution import publish
from ..models import AuditEvent, Document, DocumentLink, DocumentParty, ExtractionRun, Party
from ..storage import get_storage
from . import prepare
from .checks import low_confidence_fields, run_checks
from .classify import classify
from .draft import Draft
from .extractors.mock import MockExtractor
from .facturx import try_facturx
from .normalize import apply_rules, get_normalizer

log = logging.getLogger(__name__)

# Rough Azure list prices, for the cost column of extraction_runs (USD per page).
COST_PER_PAGE = {"prebuilt-invoice": 0.01, "prebuilt-receipt": 0.01, "prebuilt-layout": 0.01}


@lru_cache
def get_extractor():
    settings = get_settings()
    if settings.extractor == "azure":
        from .extractors.azure_docintel import AzureDocIntelExtractor

        return AzureDocIntelExtractor(settings.docintel_endpoint)
    return MockExtractor()


def retention_until(family: str, doc_date: date | None) -> date:
    base = doc_date or date.today()
    return date(base.year + family_def(family).retention_years, 12, 31)


def governance(doc: Document) -> Governance:
    fd = family_def(doc.family)
    return Governance(sensitivity=fd.sensitivity, allowed_roles=[r.value for r in fd.roles],
                      retention_until=doc.retention_until, legal_hold=doc.legal_hold)


def build_canonical(doc: Document, draft: Draft, run_id: str, llm_model: str | None) -> CanonicalDocument:
    return CanonicalDocument(
        document_id=doc.id,
        version=doc.version,
        family=doc.family,
        document_type=draft.document_type,
        status="needs_review",
        source=SourceInfo(channel=doc.channel, pages=doc.page_count, sha256=doc.sha256,
                          structured=draft.structured, filename=doc.original_filename),
        governance=governance(doc),
        parties=draft.parties,
        document_number=draft.document_number,
        document_date=draft.document_date,
        due_date=draft.due_date,
        currency=draft.currency,
        totals=draft.totals,
        payload=draft.payload,
        extraction=ExtractionInfo(extractor=draft.extractor, llm_model=llm_model, run_id=run_id,
                                  processed_at=datetime.now(UTC)),
    )


def business_duplicate(session: Session, doc: Document, canon: CanonicalDocument) -> Document | None:
    """Same supplier + same number + same amount already known (different file)."""
    supplier = canon.party("supplier") or canon.party("merchant")
    number, gross = canon.document_number.value, canon.totals.gross.value
    if not (supplier and supplier.name.value and number and gross is not None):
        return None
    candidates = session.scalars(
        select(Document).where(Document.family == doc.family, Document.id != doc.id, Document.deleted_at.is_(None),
                               Document.status.in_(["ready", "needs_review"]))
    ).all()
    for other in candidates:
        r = other.result or {}
        try:
            if r.get("document_number", {}).get("value") == number and \
                    Decimal(str(r.get("totals", {}).get("gross", {}).get("value"))) == gross:
                return other
        except (TypeError, ArithmeticError):
            continue
    return None


def decide(canon: CanonicalDocument, settings: Settings) -> str:
    if any(c.status == "fail" for c in canon.checks) or any(c.status == "warn" for c in canon.checks):
        return "needs_review"
    if low_confidence_fields(canon, settings.confidence_threshold):
        return "needs_review"
    if not family_def(canon.family).real_extraction and not canon.source.structured:
        return "needs_review"  # simulated families are always reviewed by a person
    return "ready"


def finalize(session: Session, doc: Document, canon: CanonicalDocument, settings: Settings, extra: list[Check] = (),
             event_type: str = "processed", allow_ready: bool = True) -> None:
    """Checks → decision → save → link parties → publish. Also used after a correction.

    allow_ready=False keeps a document under review even when every check passes: a person
    must validate it explicitly before it is distributed for the first time.
    """
    canon.checks = run_checks(canon, settings.amount_tolerance) + list(extra)
    for path in low_confidence_fields(canon, settings.confidence_threshold):
        canon.checks.append(Check(rule="low_confidence", status="warn", fields=[path], detail="Lecture incertaine"))
    dup = business_duplicate(session, doc, canon)
    if dup is not None:
        canon.checks.append(Check(rule="duplicate", status="warn", fields=["document_number"],
                                  detail=f"Même n° et même montant que {dup.id}"))
        canon.links.append(LinkRef(to_document_id=dup.id, kind="possible_duplicate_of", source="rule"))
    canon.status = decide(canon, settings)
    if canon.status == "ready" and not allow_ready:
        canon.status = "needs_review"
    doc.status = canon.status
    doc.document_type = canon.document_type
    doc.result = canon.model_dump(mode="json")
    _link_parties(session, doc, canon)
    publish(session, doc, event_type)


def _link_parties(session: Session, doc: Document, canon: CanonicalDocument) -> None:
    for p in canon.parties:
        ident = p.siren.value or p.iban.value or (p.name.value or "").upper()
        if not ident:
            continue
        party = session.scalars(select(Party).where(Party.kind == p.role, Party.identifier == ident)).first()
        if party is None:
            party = Party(kind=p.role, name=p.name.value or ident, identifier=ident)
            session.add(party)
            session.flush()
        if not session.get(DocumentParty, (doc.id, party.id, p.role)):
            session.add(DocumentParty(document_id=doc.id, party_id=party.id, role=p.role))
        p.party_id = party.id
    doc.result = canon.model_dump(mode="json")


def _load_and_prepare(doc: Document) -> prepare.Prepared:
    storage = get_storage()
    if doc.content_type == "application/pdf":
        prepared = prepare.from_pdf(storage.read(f"{doc.blob_prefix}/original.pdf"))
    else:
        pages = [storage.read(f"{doc.blob_prefix}/pages/{i}.jpg") for i in range(1, doc.page_count + 1)]
        prepared = prepare.from_images(pages)
        storage.write(f"{doc.blob_prefix}/assembled.pdf", prepared.pdf, "application/pdf")
    for i, preview in enumerate(prepared.previews, start=1):
        storage.write(f"{doc.blob_prefix}/preview/{i}.jpg", preview, "image/jpeg")
    return prepared


def process_document(session: Session, document_id: str) -> Document:
    settings = get_settings()
    doc = session.get(Document, document_id)
    if doc is None or doc.deleted_at is not None:
        raise LookupError(document_id)
    started = time.monotonic()
    run = ExtractionRun(document_id=doc.id)
    session.add(run)
    session.flush()
    doc.status = "processing"
    session.commit()

    try:
        # 1. Preparation: one PDF, previews, fingerprint, file-level duplicate.
        prepared = _load_and_prepare(doc)
        doc.sha256, doc.page_count = prepared.sha256, prepared.page_count
        same_file = session.scalars(
            select(Document).where(Document.sha256 == prepared.sha256, Document.id != doc.id,
                                   Document.deleted_at.is_(None), Document.status != "duplicate")
        ).first()
        if same_file is not None:
            doc.status, doc.duplicate_of, doc.family = "duplicate", same_file.id, same_file.family
            doc.sensitivity = same_file.sensitivity
            session.add(DocumentLink(from_id=doc.id, to_id=same_file.id, kind="duplicate_of", source="rule", confirmed=True))
            session.add(AuditEvent(document_id=doc.id, action="duplicate", actor_id="system", detail=same_file.id))
            run.duration_ms = int((time.monotonic() - started) * 1000)
            session.commit()
            return doc

        # 2. Structured shortcut: Factur-X needs no OCR and no LLM.
        draft = try_facturx(prepared.pdf, settings.company_siren) if doc.content_type == "application/pdf" else None

        # 3. Classification: the user's choice wins, then rules on the text.
        if draft is None:
            extractor = get_extractor()
            if doc.family_hint and doc.family_hint != "auto":
                family, doc_type = Family(doc.family_hint), None
            else:
                text = prepared.text or extractor.classify_text(prepared.pdf)
                family, doc_type, _conf = classify(text, doc.original_filename)
                if family == Family.OTHER and settings.extractor == "mock":
                    family = Family.PURCHASE  # demo mode: unknown photos are treated as purchases
            doc.family = family.value
        else:
            doc.family = draft.family or Family.PURCHASE.value

        # 4. Sensitivity and retention, before any extraction.
        fd = FAMILIES[Family(doc.family)]
        doc.sensitivity = fd.sensitivity.value

        # 5. Extraction (registry: Document Intelligence model per family, or mock).
        llm_model = None
        if draft is None:
            draft = extractor.extract(prepared.pdf, doc.family, doc.sha256)
            draft.family = draft.family or doc.family
            if doc_type and draft.document_type == "unknown":
                draft.document_type = doc_type
            draft.text = draft.text or prepared.text
            if draft.raw:
                key = f"{doc.blob_prefix}/runs/{run.id}.json"
                get_storage().write(key, json.dumps(draft.raw, default=str).encode(), "application/json")
                run.raw_blob_key = key
            run.estimated_cost_usd = COST_PER_PAGE.get(fd.docintel_model or "", 0) * doc.page_count

        # 6. Normalisation: rules, then the LLM to fill gaps.
        draft = apply_rules(draft, settings)
        doc.family = draft.family or doc.family
        doc.sensitivity = family_def(doc.family).sensitivity.value
        extra: list[Check] = []
        normalizer = get_normalizer(settings)
        if normalizer and not draft.structured:
            draft, extra = normalizer.enrich(draft)
            llm_model = settings.azure_openai_deployment
        doc.retention_until = retention_until(doc.family, draft.document_date.value)

        # 7-9. Checks, decision, publication.
        doc.version += 1
        canon = build_canonical(doc, draft, run.id, llm_model)
        session.add(AuditEvent(document_id=doc.id, action="processed", actor_id="system",
                               detail=f"{doc.family} · {draft.extractor}"))
        finalize(session, doc, canon, settings, extra)
        run.extractor, run.llm_model = draft.extractor, llm_model
        run.duration_ms = int((time.monotonic() - started) * 1000)
        session.commit()
        return doc
    except Exception as exc:
        session.rollback()
        log.exception("Pipeline failed for %s", document_id)
        doc = session.get(Document, document_id)
        doc.status, doc.error = "failed", f"{type(exc).__name__}: {exc}"[:2000]
        run = session.get(ExtractionRun, run.id)
        if run:
            run.error = doc.error
        session.add(AuditEvent(document_id=doc.id, action="failed", actor_id="system", detail=doc.error))
        session.commit()
        raise
