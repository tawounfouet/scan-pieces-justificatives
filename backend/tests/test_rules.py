from datetime import UTC, date, datetime
from decimal import Decimal

from app.canonical import (
    AmountField,
    CanonicalDocument,
    DateField,
    ExtractionInfo,
    Governance,
    PartyRef,
    SourceInfo,
    StatementOperation,
    StatementPayload,
    TextField,
    Totals,
)
from app.exporters import documents_csv, lines_csv
from app.pipeline.checks import fr_vat_ok, iban_ok, run_checks, siren_from_fr_vat, siren_ok
from app.pipeline.classify import classify
from app.pipeline.extractors.mock import SUPPLIERS, _fr_iban, _fr_vat


def make(**kw) -> CanonicalDocument:
    base = dict(document_id="doc_x", family="purchase", document_type="invoice", status="needs_review",
                source=SourceInfo(channel="mobile_scan", pages=1), governance=Governance(sensitivity="internal", allowed_roles=[]),
                extraction=ExtractionInfo(extractor="test", processed_at=datetime.now(UTC)))
    base.update(kw)
    return CanonicalDocument(**base)


def test_identifiers():
    siren = SUPPLIERS[0][1]
    assert siren_ok(siren) and not siren_ok("123456789")
    vat = _fr_vat(siren)
    assert fr_vat_ok(vat) and siren_from_fr_vat(vat) == siren
    assert iban_ok(_fr_iban("30006000011234567890189"))
    assert not iban_ok("FR7630006000011234567890188")


def test_totals_and_dates():
    doc = make(
        totals=Totals(net=AmountField(value=Decimal("100")), vat_total=AmountField(value=Decimal("20")),
                      gross=AmountField(value=Decimal("125"))),
        document_date=DateField(value=date(2026, 11, 28)), due_date=DateField(value=date(2026, 11, 1)),
    )
    rules = {c.rule: c.status for c in run_checks(doc, today=date(2026, 12, 7))}
    assert rules["totals_balance"] == "fail"
    assert rules["due_date_after_document_date"] == "fail"
    assert rules["date_not_in_future"] == "pass"


def test_statement_balance():
    doc = make(family="bank", payload=StatementPayload(
        opening_balance=AmountField(value=Decimal("100")), closing_balance=AmountField(value=Decimal("150")),
        operations=[StatementOperation(amount=Decimal("80")), StatementOperation(amount=Decimal("-30"))]))
    assert {c.rule: c.status for c in run_checks(doc)}["statement_balance"] == "pass"


def test_classify():
    assert classify("RELEVÉ DE COMPTE  Ancien solde  Nouveau solde")[0] == "bank"
    assert classify("Bulletin de paie  Net à payer")[0] == "payroll"
    assert classify("Extrait Kbis  Greffe du tribunal de commerce")[0] == "legal"
    assert classify("rien d'utile")[0] == "other"


def test_csv_dialects():
    doc = make(parties=[PartyRef(role="supplier", name=TextField(value="ACME"))],
               totals=Totals(net=AmountField(value=Decimal("1250")), vat_total=AmountField(value=Decimal("250")),
                             gross=AmountField(value=Decimal("1500"))))
    result = doc.model_dump(mode="json")
    fr = documents_csv([result], "fr").decode("utf-8")
    assert fr.startswith("﻿document_id;") and ";1250,00;250,00;1500,00;" in fr
    std = documents_csv([result], "rfc4180").decode("utf-8")
    assert std.startswith("document_id,") and ",1250.00,250.00,1500.00," in std
    assert lines_csv([result], "fr").decode("utf-8").count("\r\n") == 1  # header only


def test_pdf_preparation_is_thread_safe():
    """PDFium crashes the process when used from several threads at once (INLINE_WORKER + uploads)."""
    from concurrent.futures import ThreadPoolExecutor

    from app.pipeline.prepare import from_pdf
    from tests.conftest import text_pdf

    pdf = text_pdf(["FACTURE", "Total 10,00"])
    with ThreadPoolExecutor(8) as pool:
        counts = list(pool.map(lambda _: from_pdf(pdf).page_count, range(64)))
    assert counts == [1] * 64
