"""Mock extractor: deterministic, realistic data so the whole chain runs without Azure.

The same document (same SHA-256) always yields the same values. About one document in
two gets a low-confidence due date, to exercise the review flow in the app.
"""

import random
from datetime import date, timedelta
from decimal import Decimal

from ...canonical import (
    AmountField,
    BBox,
    DateField,
    GenericPayload,
    InvoiceLine,
    InvoicePayload,
    PartyRef,
    PayslipPayload,
    ReceiptPayload,
    StatementOperation,
    StatementPayload,
    TextField,
    Totals,
    VatLine,
)
from ..draft import Draft


def _luhn_complete(prefix8: str) -> str:
    for d in range(10):
        candidate = prefix8 + str(d)
        total = 0
        for i, ch in enumerate(reversed(candidate)):
            n = int(ch) * (2 if i % 2 else 1)
            total += n - 9 if n > 9 else n
        if total % 10 == 0:
            return candidate
    raise AssertionError


def _fr_vat(siren: str) -> str:
    return f"FR{(12 + 3 * (int(siren) % 97)) % 97:02d}{siren}"


def _fr_iban(bban: str) -> str:
    numeric = "".join(str(int(c, 36)) for c in bban + "FR00")
    return f"FR{98 - int(numeric) % 97:02d}{bban}"


SUPPLIERS = [
    ("ACME Fournitures SAS", _luhn_complete("55210055"), "Papier A4 80 g, carton de 5", Decimal("25.00")),
    ("Papeterie Martin", _luhn_complete("43215678"), "Classeurs à levier, lot de 10", Decimal("12.40")),
    ("Atelier Numérique SARL", _luhn_complete("81234567"), "Maintenance poste de travail", Decimal("95.00")),
    ("Transports Leroy", _luhn_complete("39876543"), "Transport palette Lyon–Paris", Decimal("180.00")),
]
MERCHANTS = [
    ("Brasserie du Port", "meals", Decimal("10")),
    ("Hôtel Le Central", "lodging", Decimal("10")),
    ("Taxi Parisien", "transport", Decimal("10")),
    ("Station Total Énergies A6", "fuel", Decimal("20")),
]

Q = Decimal("0.01")


def _t(v, c=0.95, box=None):
    return TextField(value=v, confidence=c, source="mock", bbox=box)


def _a(v, c=0.96, box=None):
    return AmountField(value=v, confidence=c, source="mock", bbox=box)


def _d(v, c=0.97, box=None):
    return DateField(value=v, confidence=c, source="mock", bbox=box)


def _box(x0, y0, x1, y1, page=1):
    return BBox(page=page, x0=x0, y0=y0, x1=x1, y1=y1)


class MockExtractor:
    name = "mock"

    def classify_text(self, pdf_bytes: bytes) -> str:
        return ""

    def extract(self, pdf_bytes: bytes, family: str, seed: str) -> Draft:
        rng = random.Random(seed)
        today = date.today()
        doc_date = today - timedelta(days=rng.randint(2, 20))
        method = {
            "purchase": self._invoice, "sale": self._invoice, "expense": self._receipt,
            "bank": self._statement, "payroll": self._payslip,
        }.get(family, self._generic)
        draft = method(rng, doc_date, family)
        draft.extractor = self.name
        return draft

    def _invoice(self, rng, doc_date, family):
        name, siren, label, unit = rng.choice(SUPPLIERS)
        qty = Decimal(rng.choice([2, 5, 10, 20, 50]))
        net = (qty * unit).quantize(Q)
        vat = (net * Decimal("0.20")).quantize(Q)
        due_conf = 0.62 if rng.random() < 0.5 else 0.93
        supplier = PartyRef(
            role="supplier", name=_t(name, 0.97, _box(0.06, 0.05, 0.42, 0.09)),
            siren=_t(siren, 0.91, _box(0.30, 0.94, 0.48, 0.965)),
            vat_number=_t(_fr_vat(siren), 0.95, _box(0.50, 0.94, 0.74, 0.965)),
            iban=_t(_fr_iban("30006000011234567890189"), 0.9, _box(0.06, 0.88, 0.5, 0.91)),
        )
        return Draft(
            family=family,
            document_type="invoice",
            parties=[supplier],
            document_number=_t(f"F-{doc_date.year}-{rng.randint(1000, 9999)}", 0.99, _box(0.62, 0.08, 0.92, 0.11)),
            document_date=_d(doc_date, 0.98, _box(0.62, 0.115, 0.92, 0.145)),
            due_date=_d(doc_date + timedelta(days=30), due_conf, _box(0.62, 0.15, 0.94, 0.18)),
            totals=Totals(
                net=_a(net, 0.96, _box(0.68, 0.74, 0.94, 0.77)),
                vat_total=_a(vat, 0.95, _box(0.68, 0.775, 0.94, 0.805)),
                gross=_a(net + vat, 0.97, _box(0.68, 0.81, 0.94, 0.845)),
                vat=[VatLine(rate=Decimal("20"), base=net, amount=vat)],
            ),
            payload=InvoicePayload(
                direction="issued" if family == "sale" else "received",
                lines=[InvoiceLine(description=label, quantity=qty, unit_price=unit, net=net, vat_rate=Decimal("20"))],
                payment_terms="Virement à 30 jours",
            ),
        )

    def _receipt(self, rng, doc_date, family):
        name, category, rate = rng.choice(MERCHANTS)
        gross = Decimal(rng.randint(1500, 22000)) / 100
        net = (gross / (1 + rate / 100)).quantize(Q)
        vat = gross - net
        return Draft(
            family=family,
            document_type="receipt",
            parties=[PartyRef(role="merchant", name=_t(name, 0.94, _box(0.1, 0.04, 0.9, 0.09)))],
            document_date=_d(doc_date, 0.96, _box(0.1, 0.12, 0.5, 0.15)),
            totals=Totals(
                net=_a(net, 0.9), vat_total=_a(vat, 0.9, _box(0.55, 0.7, 0.9, 0.73)),
                gross=_a(gross, 0.97, _box(0.55, 0.75, 0.9, 0.8)),
                vat=[VatLine(rate=rate, base=net, amount=vat)],
            ),
            payload=ReceiptPayload(
                category=_t(category, 0.85), payment_method=_t("card", 0.8),
                recoverable_vat=_a(vat if category != "lodging" or rng.random() < 0.5 else Decimal("0"), 0.8),
            ),
        )

    def _statement(self, rng, doc_date, family):
        start = doc_date.replace(day=1) - timedelta(days=1)
        start = start.replace(day=1)
        end = doc_date.replace(day=1) - timedelta(days=1)
        opening = Decimal(rng.randint(1_000_000, 9_000_000)) / 100
        ops = []
        for i in range(8):
            amount = Decimal(rng.randint(-250_000, 180_000)) / 100
            ops.append(StatementOperation(date=start + timedelta(days=3 * i + 1),
                                          label=rng.choice(["VIR SEPA ACME FOURNITURES", "PRLV URSSAF", "VIR CLIENT DURAND",
                                                            "CB FRAIS DEPLACEMENT", "COMMISSION TENUE DE COMPTE"]),
                                          amount=amount))
        closing = opening + sum(o.amount for o in ops)
        return Draft(
            family=family,
            document_type="bank_statement",
            parties=[PartyRef(role="bank", name=_t("Banque Exemple", 0.95))],
            document_date=_d(end, 0.95),
            payload=StatementPayload(
                account_iban=_t(_fr_iban("30006000011234567890189"), 0.93),
                period_start=_d(start, 0.94), period_end=_d(end, 0.94),
                opening_balance=_a(opening, 0.95), closing_balance=_a(closing, 0.95), operations=ops,
            ),
        )

    def _payslip(self, rng, doc_date, family):
        gross = Decimal(rng.randint(250_000, 600_000)) / 100
        contrib = (gross * Decimal("0.22")).quantize(Q)
        net = gross - contrib
        period = (doc_date.replace(day=1) - timedelta(days=1)).strftime("%Y-%m")
        return Draft(
            family=family,
            document_type="payslip",
            parties=[PartyRef(role="employee", name=_t(f"EMP-{rng.randint(10000, 99999)}", 0.9))],
            payload=PayslipPayload(
                employee_ref=_t(f"EMP-{rng.randint(10000, 99999)}", 0.9), period=_t(period, 0.95),
                gross=_a(gross, 0.9), employee_contributions=_a(contrib, 0.85),
                net_before_tax=_a(net, 0.9), net_taxable=_a((net * Decimal("1.02")).quantize(Q), 0.85),
            ),
        )

    def _generic(self, rng, doc_date, family):
        titles = {
            "contract": ("contract", "Contrat de maintenance informatique"),
            "legal": ("kbis", "Extrait Kbis"),
            "admin": ("vigilance_certificate", "Attestation de vigilance URSSAF"),
        }
        doc_type, title = titles.get(family, ("unknown", "Document non reconnu"))
        name, siren, *_ = rng.choice(SUPPLIERS)
        return Draft(
            family=family,
            document_type=doc_type,
            parties=[PartyRef(role="other", name=_t(name, 0.8), siren=_t(siren, 0.8))],
            document_date=_d(doc_date, 0.85),
            payload=GenericPayload(
                title=_t(title, 0.8), effective_date=_d(doc_date, 0.75),
                end_date=_d(doc_date + timedelta(days=3 * 365), 0.6) if family == "contract" else _d(None),
                reference=_t(f"REF-{rng.randint(100, 999)}", 0.7),
                summary="Famille en mode simulé : valeurs à vérifier avant usage.",
            ),
        )
