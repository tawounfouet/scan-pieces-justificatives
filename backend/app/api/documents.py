import csv
import io
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Annotated, Literal

from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, Query, Request, Response, UploadFile, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import exporters
from ..canonical import AmountField, CanonicalDocument, Check, PayslipPayload, SourceInfo, TextField
from ..config import Settings, get_settings
from ..db import SessionLocal, get_session
from ..families import FAMILIES, TARGET_LABELS, Role, Target, family_def
from ..integrations.distribution import publish, targets_for
from ..jobs import get_queue
from ..models import AuditEvent, Correction, Delivery, Document, DocumentLink, DocumentParty, now
from ..pipeline import prepare
from ..pipeline.draft import Draft
from ..pipeline.runner import build_canonical, finalize, process_document, retention_until
from ..security import User, can_edit, can_view, current_user
from ..storage import get_storage
from .schemas import (
    BulkIds,
    BulkItem,
    BulkResult,
    DeliveryOut,
    DeliveryReport,
    DocumentCreate,
    DocumentCreated,
    DocumentDetail,
    DocumentPage,
    DocumentSummary,
    ExportRequest,
    FieldPatch,
    HistoryItem,
    ImportRowResult,
    Journey,
    MarkDuplicate,
    PageUrl,
    PayrollImportResult,
    Reclassify,
    UploadTarget,
)

router = APIRouter(prefix="/v1", tags=["documents"])
SessionDep = Annotated[Session, Depends(get_session)]
UserDep = Annotated[User, Depends(current_user)]

MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."]
TYPE_LABELS = {"invoice": "facture", "credit_note": "avoir", "receipt": "ticket", "bank_statement": "relevé",
               "payslip": "bulletin", "contract": "contrat", "kbis": "Kbis", "vigilance_certificate": "attestation"}
HISTORY_LABELS = {"created": "Créée", "submitted": "Envoyée", "processed": "Données extraites", "validated": "Validée",
                  "corrected": "Corrigée", "duplicate": "Doublon détecté", "failed": "Échec du traitement",
                  "exported": "Exportée", "reprocess": "Retraitement demandé", "deleted": "Supprimée",
                  "reclassified": "Famille changée",
                  "event.processed": "Distribuée", "event.validated": "Distribuée", "event.corrected": "Version distribuée"}


def fr_amount(value) -> str | None:
    try:
        d = Decimal(str(value))
    except (InvalidOperation, TypeError):
        return None
    whole, frac = f"{abs(d):.2f}".split(".")
    whole = f"{int(whole):,}".replace(",", " ")
    return f"{'-' if d < 0 else ''}{whole},{frac} €"


def fr_date(value: str | None) -> str | None:
    if not value:
        return None
    d = date.fromisoformat(value)
    return f"{d.day} {MONTHS[d.month - 1]}"


def summarize(doc: Document) -> DocumentSummary:
    r = doc.result or {}
    label = family_def(doc.family).label if doc.family else "Détection en cours"
    party = next(iter(r.get("parties", [])), {})
    payload = r.get("payload", {})
    title = (party.get("name") or {}).get("value") or (payload.get("title") or {}).get("value") or doc.original_filename or label
    if doc.family == "payroll":
        title = f"Bulletin {(payload.get('period') or {}).get('value') or ''}".strip()
    type_label = TYPE_LABELS.get(doc.document_type or "", "")
    when = fr_date((r.get("document_date") or {}).get("value")) or f"{doc.created_at.day} {MONTHS[doc.created_at.month - 1]}"
    subtitle = " · ".join(x for x in (label, type_label, when) if x)
    amount = fr_amount((r.get("totals", {}).get("gross") or {}).get("value"))
    if payload.get("kind") == "statement":
        amount = f"{len(payload.get('operations', []))} opér."
    if payload.get("kind") == "payslip":
        amount = fr_amount((payload.get("net_before_tax") or {}).get("value"))
    return DocumentSummary(
        id=doc.id, status=doc.status, family=doc.family, family_label=label if doc.family else None,
        document_type=doc.document_type, channel=doc.channel, sensitivity=doc.sensitivity,
        restricted=doc.sensitivity in ("restricted", "highly_sensitive"), title=title, subtitle=subtitle,
        amount=amount, page_count=doc.page_count, version=doc.version, created_at=doc.created_at,
        duplicate_of=doc.duplicate_of,
    )


def get_doc(session: Session, user: User, document_id: str, edit: bool = False) -> Document:
    doc = session.get(Document, document_id)
    if doc is None or doc.deleted_at is not None or not can_view(user, doc):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Pièce introuvable")  # same answer when forbidden
    if edit and not can_edit(user, doc):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Modification non autorisée")
    return doc


def audit(session: Session, request: Request | None, user: User, action: str, doc_id: str | None, detail: str | None = None):
    session.add(AuditEvent(document_id=doc_id, action=action, actor_id=user.id, detail=detail,
                           ip=request.client.host if request and request.client else None))


def _run_inline(document_id: str) -> None:
    with SessionLocal() as session:
        try:
            process_document(session, document_id)
        except Exception:
            pass  # status is already "failed" with the error recorded


@router.post("/documents", response_model=DocumentCreated, status_code=201)
def create_document(body: DocumentCreate, session: SessionDep, user: UserDep, request: Request):
    hint = body.family_hint if body.family_hint == "auto" or body.family_hint in FAMILIES else "auto"
    doc = Document(owner_id=user.id, owner_name=user.name, entity=user.entity, family_hint=hint,
                   channel=body.channel, page_count=1 if body.content_type == "application/pdf" else body.pages,
                   content_type=body.content_type, original_filename=body.filename,
                   sensitivity=family_def(hint).sensitivity if hint != "auto" else "internal")
    doc.blob_prefix = f"{date.today():%Y/%m}/{doc.id or ''}"
    session.add(doc)
    session.flush()
    doc.blob_prefix = f"{date.today():%Y/%m}/{doc.id}"
    storage = get_storage()
    if body.content_type == "application/pdf":
        keys = [(1, f"{doc.blob_prefix}/original.pdf")]
    else:
        keys = [(i, f"{doc.blob_prefix}/pages/{i}.jpg") for i in range(1, body.pages + 1)]
    uploads = []
    for page, key in keys:
        signed = storage.upload_url(key, body.content_type)
        uploads.append(UploadTarget(page=page, url=signed.url, method=signed.method, headers=signed.headers,
                                    expires_at=signed.expires_at))
    audit(session, request, user, "created", doc.id, body.channel)
    session.commit()
    return DocumentCreated(document_id=doc.id, uploads=uploads)


@router.post("/documents/{document_id}/submit", response_model=DocumentSummary, status_code=202)
def submit_document(document_id: str, session: SessionDep, user: UserDep, background: BackgroundTasks,
                    request: Request, settings: Settings = Depends(get_settings)):
    doc = get_doc(session, user, document_id, edit=True)
    if doc.status not in ("draft", "failed"):
        raise HTTPException(status.HTTP_409_CONFLICT, "Pièce déjà envoyée")
    storage = get_storage()
    expected = [f"{doc.blob_prefix}/original.pdf"] if doc.content_type == "application/pdf" else \
        [f"{doc.blob_prefix}/pages/{i}.jpg" for i in range(1, doc.page_count + 1)]
    missing = [k.rsplit("/", 1)[-1] for k in expected if not storage.exists(k)]
    if missing:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Fichiers manquants : {', '.join(missing)}")
    doc.status = "uploaded"
    audit(session, request, user, "submitted", doc.id)
    if settings.inline_worker:
        session.commit()
        background.add_task(_run_inline, doc.id)
    else:
        get_queue().enqueue(session, doc.id)
        session.commit()
    return summarize(doc)


@router.get("/documents", response_model=DocumentPage)
def list_documents(session: SessionDep, user: UserDep,
                   status_: Annotated[str | None, Query(alias="status")] = None,
                   family: str | None = None, q: str | None = None, party_id: str | None = None,
                   date_from: date | None = None, date_to: date | None = None,
                   limit: int = Query(50, le=500), offset: int = 0):
    stmt = select(Document).where(Document.deleted_at.is_(None), Document.status != "draft").order_by(Document.created_at.desc())
    if status_:
        stmt = stmt.where(Document.status.in_(status_.split(",")))
    if family:
        stmt = stmt.where(Document.family.in_(family.split(",")))
    if party_id:
        stmt = stmt.where(Document.id.in_(select(DocumentParty.document_id).where(DocumentParty.party_id == party_id)))
    docs = [d for d in session.scalars(stmt).all() if can_view(user, d)]
    if date_from or date_to:
        def when(d: Document) -> date:
            v = ((d.result or {}).get("document_date") or {}).get("value")
            return date.fromisoformat(v) if v else d.created_at.date()
        docs = [d for d in docs if (not date_from or when(d) >= date_from) and (not date_to or when(d) <= date_to)]
    items = [summarize(d) for d in docs]
    if q:
        needle = q.lower()
        items = [i for i in items if needle in f"{i.title} {i.subtitle} {i.amount or ''}".lower()]
    return DocumentPage(items=items[offset: offset + limit], total=len(items))


@router.get("/documents/{document_id}", response_model=DocumentDetail)
def read_document(document_id: str, session: SessionDep, user: UserDep, request: Request):
    doc = get_doc(session, user, document_id)
    audit(session, request, user, "viewed", doc.id)
    session.commit()
    return DocumentDetail(**summarize(doc).model_dump(), error=doc.error,
                          result=CanonicalDocument.model_validate(doc.result) if doc.result else None)


@router.get("/documents/{document_id}/pages/{page}", response_model=PageUrl)
def page_url(document_id: str, page: int, session: SessionDep, user: UserDep):
    doc = get_doc(session, user, document_id)
    storage = get_storage()
    for key in (f"{doc.blob_prefix}/preview/{page}.jpg", f"{doc.blob_prefix}/pages/{page}.jpg"):
        if storage.exists(key):
            return PageUrl(page=page, url=storage.download_url(key))
    raise HTTPException(status.HTTP_404_NOT_FOUND, "Page non disponible")


def _set_field(result: dict, path: str, value) -> str | None:
    """Apply one user correction on the canonical dict; returns the old value."""
    parts = path.split(".")
    node = result
    if parts[0] == "parties" and len(parts) == 3:
        party = next((p for p in result.get("parties", []) if p.get("role") == parts[1]), None)
        if party is None:
            party = {"role": parts[1]}
            result.setdefault("parties", []).append(party)
        node, key = party, parts[2]
    else:
        for part in parts[:-1]:
            node = node.setdefault(part, {})
        key = parts[-1]
    current = node.get(key) if isinstance(node.get(key), dict) else {}
    old = current.get("value")
    node[key] = {**current, "value": value, "confidence": 1.0, "source": "user"}
    return None if old is None else str(old)


@router.patch("/documents/{document_id}/fields", response_model=DocumentDetail)
def correct_fields(document_id: str, body: FieldPatch, session: SessionDep, user: UserDep, request: Request,
                   settings: Settings = Depends(get_settings)):
    doc = get_doc(session, user, document_id, edit=True)
    if not doc.result:
        raise HTTPException(status.HTTP_409_CONFLICT, "Extraction pas encore terminée")
    was_ready = doc.status == "ready"
    result = dict(doc.result)
    for path, value in body.fields.items():
        old = _set_field(result, path, value)
        session.add(Correction(document_id=doc.id, field_path=path, old_value=old,
                               new_value=None if value is None else str(value), author_id=user.id))
    try:
        canon = CanonicalDocument.model_validate(result)
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Valeur invalide : {exc}") from exc
    doc.version += 1
    canon.version = doc.version
    canon.links = [link for link in canon.links if link.kind != "possible_duplicate_of"]
    audit(session, request, user, "corrected", doc.id, ", ".join(body.fields))
    # A correction on a validated document publishes the new version to every tool;
    # on a document under review it only re-runs the checks, validation stays explicit.
    finalize(session, doc, canon, settings, event_type="corrected", allow_ready=was_ready)
    session.commit()
    return read_document(doc.id, session, user, request)


def _validate(session: Session, doc: Document, user: User, request: Request | None) -> None:
    if doc.status not in ("needs_review", "ready"):
        raise HTTPException(status.HTTP_409_CONFLICT, "Cette pièce ne peut pas être validée dans son état actuel")
    canon = CanonicalDocument.model_validate(doc.result)
    blocking = [c for c in canon.checks if c.status == "fail"]
    if blocking:
        raise HTTPException(status.HTTP_409_CONFLICT, "Contrôles en échec : " + "; ".join(c.detail or c.rule for c in blocking))
    audit(session, request, user, "validated", doc.id)
    if doc.status != "ready":  # already-ready documents were distributed when they became ready
        canon.status = "ready"
        doc.status = "ready"
        doc.result = canon.model_dump(mode="json")
        publish(session, doc, "validated")


@router.post("/documents/{document_id}/validate", response_model=DocumentDetail)
def validate_document(document_id: str, session: SessionDep, user: UserDep, request: Request):
    doc = get_doc(session, user, document_id, edit=True)
    _validate(session, doc, user, request)
    session.commit()
    return read_document(doc.id, session, user, request)


@router.post("/documents/validate", response_model=BulkResult)
def validate_many(body: BulkIds, session: SessionDep, user: UserDep, request: Request):
    """Validate several documents at once (e.g. a payroll batch). Each one is validated or reported."""
    results = []
    for document_id in body.ids:
        try:
            doc = get_doc(session, user, document_id, edit=True)
            _validate(session, doc, user, request)
            session.commit()
            results.append(BulkItem(id=document_id, ok=True))
        except HTTPException as exc:
            session.rollback()
            results.append(BulkItem(id=document_id, ok=False, detail=str(exc.detail)))
    return BulkResult(validated=sum(r.ok for r in results), items=results)


@router.post("/documents/{document_id}/reclassify", response_model=DocumentSummary, status_code=202)
def reclassify(document_id: str, body: Reclassify, session: SessionDep, user: UserDep, background: BackgroundTasks,
               request: Request, settings: Settings = Depends(get_settings)):
    """Change the family: rights, retention and target tools change with it, so the pipeline runs again."""
    doc = get_doc(session, user, document_id, edit=True)
    if body.family not in FAMILIES or body.family == "other":
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Famille inconnue")
    target_roles = family_def(body.family).roles
    if family_def(body.family).sensitivity == "highly_sensitive" and not user.has(*target_roles):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Famille réservée à un autre profil")
    if doc.status == "ready":
        raise HTTPException(status.HTTP_409_CONFLICT, "Pièce déjà distribuée : corrigez-la plutôt que de la reclasser")
    old = doc.family
    doc.family_hint, doc.status = body.family, "uploaded"
    audit(session, request, user, "reclassified", doc.id, f"{old} → {body.family}")
    if settings.inline_worker:
        session.commit()
        background.add_task(_run_inline, doc.id)
    else:
        get_queue().enqueue(session, doc.id)
        session.commit()
    return summarize(doc)


@router.post("/documents/{document_id}/mark-duplicate", response_model=DocumentSummary)
def mark_duplicate(document_id: str, body: MarkDuplicate, session: SessionDep, user: UserDep, request: Request):
    doc = get_doc(session, user, document_id, edit=True)
    original = get_doc(session, user, body.of)
    if doc.status == "ready":
        raise HTTPException(status.HTTP_409_CONFLICT, "Pièce déjà distribuée")
    if original.id == doc.id:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Une pièce ne peut pas être son propre doublon")
    doc.status, doc.duplicate_of = "duplicate", original.id
    if doc.result:
        doc.result = {**doc.result, "status": "duplicate"}
    session.add(DocumentLink(from_id=doc.id, to_id=original.id, kind="duplicate_of", source="user", confirmed=True))
    audit(session, request, user, "duplicate", doc.id, f"marquée doublon de {original.id}")
    session.commit()
    return summarize(doc)


@router.post("/documents/{document_id}/reprocess", response_model=DocumentSummary, status_code=202)
def reprocess(document_id: str, session: SessionDep, user: UserDep, background: BackgroundTasks, request: Request,
              settings: Settings = Depends(get_settings)):
    if not user.has(Role.TECH):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Réservé au profil technique")
    doc = get_doc(session, user, document_id)
    doc.status = "uploaded"
    audit(session, request, user, "reprocess", doc.id)
    if settings.inline_worker:
        session.commit()
        background.add_task(_run_inline, doc.id)
    else:
        get_queue().enqueue(session, doc.id)
        session.commit()
    return summarize(doc)


@router.delete("/documents/{document_id}", status_code=204)
def delete_document(document_id: str, session: SessionDep, user: UserDep, request: Request):
    doc = get_doc(session, user, document_id, edit=True)
    if doc.legal_hold:
        raise HTTPException(status.HTTP_409_CONFLICT, "Pièce sous suspension légale")
    if doc.status == "ready" and doc.retention_until and doc.retention_until > date.today():
        raise HTTPException(status.HTTP_409_CONFLICT, "Durée de conservation légale non écoulée")
    doc.deleted_at = now()
    publish(session, doc, "deleted")
    audit(session, request, user, "deleted", doc.id)
    session.commit()
    return Response(status_code=204)


@router.get("/documents/{document_id}/journey", response_model=Journey)
def journey(document_id: str, session: SessionDep, user: UserDep):
    doc = get_doc(session, user, document_id)
    by_target = {d.target: d for d in doc.deliveries}
    concerned = set(targets_for(doc.family)) if doc.family else set()
    deliveries = []
    for target in Target:
        d = by_target.get(target.value)
        if d is not None:
            deliveries.append(DeliveryOut(target=target, label=TARGET_LABELS[target], status=d.status, detail=d.detail,
                                          external_ref=d.external_ref, version=d.version, updated_at=d.updated_at))
        elif target in concerned:
            detail = family_def(doc.family).targets[target]
            deliveries.append(DeliveryOut(target=target, label=TARGET_LABELS[target], status="waiting_validation",
                                          detail=detail, external_ref=None, version=None, updated_at=None))
        else:
            fam = family_def(doc.family).label.lower() if doc.family else "famille inconnue"
            deliveries.append(DeliveryOut(target=target, label=TARGET_LABELS[target], status="not_applicable",
                                          detail=f"Non concerné ({fam})",
                                          external_ref=None, version=None, updated_at=None))
    events = session.scalars(select(AuditEvent).where(AuditEvent.document_id == doc.id).order_by(AuditEvent.id)).all()
    history = [HistoryItem(at=e.created_at, label=HISTORY_LABELS[e.action], actor=e.actor_id)
               for e in events if e.action in HISTORY_LABELS]
    return Journey(document_id=doc.id, version=doc.version, channel=doc.channel, pages=doc.page_count, family=doc.family,
                   sensitivity=doc.sensitivity, retention_until=doc.retention_until, duplicate_of=doc.duplicate_of,
                   deliveries=deliveries, history=history)


@router.post("/documents/{document_id}/deliveries/{target}", response_model=DeliveryOut)
def report_delivery(document_id: str, target: Target, body: DeliveryReport, session: SessionDep, user: UserDep):
    """Called by a connector (service identity with the Tech role) to confirm a delivery."""
    if not user.has(Role.TECH):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Réservé aux connecteurs")
    doc = session.get(Document, document_id)
    if doc is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Pièce introuvable")
    d = session.scalars(select(Delivery).where(Delivery.document_id == doc.id, Delivery.target == target)).first()
    if d is None:
        d = Delivery(document_id=doc.id, target=target)
        session.add(d)
    d.status, d.external_ref, d.detail, d.version = body.status, body.external_ref, body.detail, doc.version
    session.commit()
    return DeliveryOut(target=target, label=TARGET_LABELS[target], status=d.status, detail=d.detail,
                       external_ref=d.external_ref, version=d.version, updated_at=d.updated_at)


# ---------- Exports ----------

def _result_or_409(doc: Document) -> dict:
    if not doc.result:
        raise HTTPException(status.HTTP_409_CONFLICT, "Extraction pas encore terminée")
    return doc.result


@router.get("/documents/{document_id}/export.json")
def export_json(document_id: str, session: SessionDep, user: UserDep, request: Request):
    doc = get_doc(session, user, document_id)
    body = exporters.to_json(_result_or_409(doc))
    audit(session, request, user, "exported", doc.id, "json")
    session.commit()
    return Response(body, media_type="application/json",
                    headers={"Content-Disposition": f'attachment; filename="{doc.id}.json"'})


@router.get("/documents/{document_id}/export.csv")
def export_csv(document_id: str, session: SessionDep, user: UserDep, request: Request,
               part: Literal["documents", "lines"] = "documents", dialect: Literal["fr", "rfc4180"] = "fr"):
    doc = get_doc(session, user, document_id)
    result = _result_or_409(doc)
    body = exporters.documents_csv([result], dialect) if part == "documents" else exporters.lines_csv([result], dialect)
    audit(session, request, user, "exported", doc.id, f"csv:{part}:{dialect}")
    session.commit()
    return Response(body, media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{doc.id}_{part}.csv"'})


@router.post("/exports")
def export_bundle(body: ExportRequest, session: SessionDep, user: UserDep, request: Request):
    docs = [get_doc(session, user, i) for i in body.ids]
    results = [d.result for d in docs if d.result]
    for d in docs:
        audit(session, request, user, "exported", d.id, "zip")
    session.commit()
    return Response(exporters.zip_bundle(results, body.dialect), media_type="application/zip",
                    headers={"Content-Disposition": 'attachment; filename="export-pieces.zip"'})


# ---------- Payroll batch import (payroll software: PDFs + structured export) ----------

def _dec(value: str) -> Decimal:
    return Decimal(value.replace(" ", "").replace(" ", "").replace(",", "."))


@router.post("/imports/payroll", response_model=PayrollImportResult)
def import_payroll(session: SessionDep, user: UserDep, request: Request,
                   export: Annotated[UploadFile, File(description="CSV : matricule;periode;brut;cotisations;net;net_imposable")],
                   files: Annotated[list[UploadFile], File(description="Bulletins PDF nommés <matricule>_<AAAA-MM>.pdf")],
                   settings: Settings = Depends(get_settings)):
    if not user.has(Role.HR):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Réservé aux RH")
    pdfs = {f.filename.rsplit(".", 1)[0]: f for f in files if f.filename}
    reader = csv.DictReader(io.StringIO(export.file.read().decode("utf-8-sig")), delimiter=";")
    storage, rows, created = get_storage(), [], 0
    for line in reader:
        ref, period = line["matricule"].strip(), line["periode"].strip()
        upload = pdfs.get(f"{ref}_{period}")
        if upload is None:
            rows.append(ImportRowResult(employee_ref=ref, period=period, document_id=None, status="missing_pdf",
                                        detail="Bulletin PDF absent du lot"))
            continue
        data = upload.file.read()
        doc = Document(owner_id=user.id, owner_name=user.name, entity=user.entity, family="payroll", family_hint="payroll",
                       channel="batch_import", content_type="application/pdf", original_filename=upload.filename,
                       sensitivity=family_def("payroll").sensitivity, blob_prefix="")
        session.add(doc)
        session.flush()
        doc.blob_prefix = f"{date.today():%Y/%m}/{doc.id}"
        storage.write(f"{doc.blob_prefix}/original.pdf", data, "application/pdf")
        prepared = prepare.from_pdf(data)
        for i, preview in enumerate(prepared.previews, start=1):
            storage.write(f"{doc.blob_prefix}/preview/{i}.jpg", preview, "image/jpeg")
        doc.sha256, doc.page_count, doc.version = prepared.sha256, prepared.page_count, 1
        src = lambda v: AmountField(value=_dec(v), confidence=1.0, source="import")  # noqa: E731
        payload = PayslipPayload(
            employee_ref=TextField(value=ref, confidence=1.0, source="import"),
            period=TextField(value=period, confidence=1.0, source="import"),
            gross=src(line["brut"]), employee_contributions=src(line["cotisations"]),
            net_before_tax=src(line["net"]), net_taxable=src(line["net_imposable"]),
        )
        draft = Draft(family="payroll", document_type="payslip", payload=payload, extractor="payroll-export", structured=True)
        doc.retention_until = retention_until("payroll", date.fromisoformat(f"{period}-01"))
        canon = build_canonical(doc, draft, run_id=None, llm_model=None)
        # The export is the source of truth: check the PDF shows the same net amount.
        net_text = f"{_dec(line['net']):.2f}".replace(".", ",")
        extra = [] if net_text in prepared.text.replace(" ", "").replace(" ", "") else [
            Check(rule="pdf_matches_export", status="warn", fields=["payload.net_before_tax"],
                  detail=f"Net {net_text} introuvable dans le PDF")]
        same_period = [d for d in session.scalars(select(Document).where(Document.family == "payroll",
                                                                          Document.id != doc.id,
                                                                          Document.deleted_at.is_(None))).all()
                       if (d.result or {}).get("payload", {}).get("employee_ref", {}).get("value") == ref
                       and (d.result or {}).get("payload", {}).get("period", {}).get("value") == period]
        if same_period:
            extra.append(Check(rule="duplicate", status="warn", detail=f"Déjà reçu : {same_period[0].id}"))
        canon.source = SourceInfo(channel="batch_import", pages=doc.page_count, sha256=doc.sha256, structured=True,
                                  filename=upload.filename)
        audit(session, request, user, "processed", doc.id, "import paie")
        # The HR team validates the batch explicitly (POST /v1/documents/validate) before distribution.
        finalize(session, doc, canon, settings, extra, allow_ready=False)
        created += 1
        rows.append(ImportRowResult(employee_ref=ref, period=period, document_id=doc.id, status=doc.status,
                                    detail=extra[0].detail if extra else None))
    session.commit()
    return PayrollImportResult(created=created, rows=rows)
