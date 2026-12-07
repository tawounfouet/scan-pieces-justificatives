"""Deterministic checks, independent of the LLM. Each returns Check objects."""

import re
from datetime import date
from decimal import Decimal

from ..canonical import CanonicalDocument, Check, InvoicePayload, PayslipPayload, StatementPayload

FR_VAT_RATES = {Decimal("20"), Decimal("10"), Decimal("5.5"), Decimal("2.1"), Decimal("0")}


def luhn_ok(digits: str) -> bool:
    if not digits.isdigit():
        return False
    total = 0
    for i, ch in enumerate(reversed(digits)):
        n = int(ch)
        if i % 2 == 1:
            n *= 2
            n = n - 9 if n > 9 else n
        total += n
    return total % 10 == 0


def siren_ok(siren: str) -> bool:
    s = re.sub(r"\s", "", siren)
    return len(s) == 9 and luhn_ok(s)


def iban_ok(iban: str) -> bool:
    s = re.sub(r"\s", "", iban).upper()
    if not re.fullmatch(r"[A-Z]{2}\d{2}[A-Z0-9]{10,30}", s):
        return False
    rearranged = s[4:] + s[:4]
    numeric = "".join(str(int(c, 36)) for c in rearranged)
    return int(numeric) % 97 == 1


def fr_vat_ok(vat: str) -> bool:
    s = re.sub(r"\s", "", vat).upper()
    m = re.fullmatch(r"FR(\d{2})(\d{9})", s)
    if not m:
        return False
    key, siren = int(m.group(1)), int(m.group(2))
    return key == (12 + 3 * (siren % 97)) % 97


def siren_from_fr_vat(vat: str) -> str | None:
    m = re.fullmatch(r"FR\d{2}(\d{9})", re.sub(r"\s", "", vat or "").upper())
    return m.group(1) if m else None


def _close(a: Decimal, b: Decimal, tol: Decimal) -> bool:
    return abs(a - b) <= tol


def run_checks(doc: CanonicalDocument, tolerance: float = 0.02, today: date | None = None) -> list[Check]:
    tol = Decimal(str(tolerance))
    today = today or date.today()
    checks: list[Check] = []
    t = doc.totals

    net, vat, gross = t.net.value, t.vat_total.value, t.gross.value
    if net is not None and vat is not None and gross is not None:
        ok = _close(net + vat, gross, tol)
        checks.append(Check(rule="totals_balance", status="pass" if ok else "fail",
                            detail=None if ok else f"HT {net} + TVA {vat} ≠ TTC {gross}",
                            fields=["totals.net", "totals.vat_total", "totals.gross"]))

    if t.vat:
        bad = [str(v.rate) for v in t.vat if v.rate not in FR_VAT_RATES]
        checks.append(Check(rule="vat_rates_allowed", status="warn" if bad else "pass",
                            detail=f"Taux inhabituels : {', '.join(bad)}" if bad else None, fields=["totals.vat"]))

    if isinstance(doc.payload, InvoicePayload) and doc.payload.lines and net is not None:
        line_sum = sum((line.net or Decimal(0)) for line in doc.payload.lines)
        ok = _close(line_sum, net, tol)
        checks.append(Check(rule="lines_sum_to_net", status="pass" if ok else "warn",
                            detail=None if ok else f"Somme des lignes {line_sum} ≠ HT {net}", fields=["payload.lines"]))

    for party in doc.parties:
        if party.siren.value:
            ok = siren_ok(party.siren.value)
            checks.append(Check(rule="siren_valid", status="pass" if ok else "fail",
                                detail=None if ok else f"SIREN {party.siren.value} invalide", fields=[f"parties.{party.role}.siren"]))
        if party.vat_number.value and party.vat_number.value.upper().startswith("FR"):
            ok = fr_vat_ok(party.vat_number.value)
            checks.append(Check(rule="vat_number_valid", status="pass" if ok else "fail",
                                detail=None if ok else "N° de TVA intracommunautaire invalide",
                                fields=[f"parties.{party.role}.vat_number"]))
        if party.iban.value:
            ok = iban_ok(party.iban.value)
            checks.append(Check(rule="iban_valid", status="pass" if ok else "fail",
                                detail=None if ok else "IBAN invalide", fields=[f"parties.{party.role}.iban"]))

    d, due = doc.document_date.value, doc.due_date.value
    if d is not None:
        ok = d <= today
        checks.append(Check(rule="date_not_in_future", status="pass" if ok else "fail",
                            detail=None if ok else f"Date {d} dans le futur", fields=["document_date"]))
    if d is not None and due is not None:
        ok = due >= d
        checks.append(Check(rule="due_date_after_document_date", status="pass" if ok else "fail",
                            detail=None if ok else "Échéance antérieure à la date de la pièce", fields=["due_date"]))

    if isinstance(doc.payload, StatementPayload):
        p = doc.payload
        if p.opening_balance.value is not None and p.closing_balance.value is not None and p.operations:
            computed = p.opening_balance.value + sum((o.amount or Decimal(0)) for o in p.operations)
            ok = _close(computed, p.closing_balance.value, tol)
            checks.append(Check(rule="statement_balance", status="pass" if ok else "fail",
                                detail=None if ok else f"Solde calculé {computed} ≠ solde final {p.closing_balance.value}",
                                fields=["payload.closing_balance"]))
        if p.account_iban.value:
            ok = iban_ok(p.account_iban.value)
            checks.append(Check(rule="iban_valid", status="pass" if ok else "fail", fields=["payload.account_iban"]))

    if isinstance(doc.payload, PayslipPayload):
        p = doc.payload
        if None not in (p.gross.value, p.employee_contributions.value, p.net_before_tax.value):
            ok = _close(p.gross.value - p.employee_contributions.value, p.net_before_tax.value, tol)
            checks.append(Check(rule="payslip_net", status="pass" if ok else "fail",
                                detail=None if ok else "Brut − cotisations ≠ net avant impôt", fields=["payload.net_before_tax"]))
    return checks


def low_confidence_fields(doc: CanonicalDocument, threshold: float) -> list[str]:
    """Key fields read with a confidence under the threshold."""
    candidates = {
        "document_number": doc.document_number,
        "document_date": doc.document_date,
        "due_date": doc.due_date,
        "totals.net": doc.totals.net,
        "totals.gross": doc.totals.gross,
    }
    for party in doc.parties:
        candidates[f"parties.{party.role}.name"] = party.name
    return [
        path for path, f in candidates.items()
        if f.value is not None and f.confidence is not None and f.source not in ("user", "facturx", "import")
        and f.confidence < threshold
    ]
