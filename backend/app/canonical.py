"""Canonical document model: one envelope for every family, a typed payload per family.

This model is the contract between the pipeline, the API, the exports (JSON/CSV) and the
mobile app (TypeScript types are generated from the OpenAPI schema).
"""

from datetime import date as Date
from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, Field

SCHEMA_VERSION = "1.0"

Source = Literal["docintel", "llm", "facturx", "rule", "user", "mock", "import"]


class BBox(BaseModel):
    """Where a value was read: page number (1-based) and a box normalised to 0..1."""

    page: int = 1
    x0: float
    y0: float
    x1: float
    y1: float


class TextField(BaseModel):
    value: str | None = None
    confidence: float | None = None
    source: Source | None = None
    bbox: BBox | None = None


class DateField(BaseModel):
    value: Date | None = None
    confidence: float | None = None
    source: Source | None = None
    bbox: BBox | None = None


class AmountField(BaseModel):
    value: Decimal | None = None
    confidence: float | None = None
    source: Source | None = None
    bbox: BBox | None = None


class PartyRef(BaseModel):
    role: Literal["supplier", "customer", "employee", "bank", "administration", "merchant", "other"]
    name: TextField = TextField()
    siren: TextField = TextField()
    vat_number: TextField = TextField()
    iban: TextField = TextField()
    party_id: str | None = None


class VatLine(BaseModel):
    rate: Decimal
    base: Decimal | None = None
    amount: Decimal | None = None


class Totals(BaseModel):
    net: AmountField = AmountField()
    vat: list[VatLine] = []
    vat_total: AmountField = AmountField()
    gross: AmountField = AmountField()


class InvoiceLine(BaseModel):
    description: str | None = None
    quantity: Decimal | None = None
    unit_price: Decimal | None = None
    net: Decimal | None = None
    vat_rate: Decimal | None = None


class InvoicePayload(BaseModel):
    kind: Literal["invoice"] = "invoice"
    direction: Literal["received", "issued"] = "received"
    lines: list[InvoiceLine] = []
    payment_terms: str | None = None


class ReceiptPayload(BaseModel):
    kind: Literal["receipt"] = "receipt"
    category: TextField = TextField()  # meals, lodging, transport, fuel, supplies, other
    payment_method: TextField = TextField()
    recoverable_vat: AmountField = AmountField()


class StatementOperation(BaseModel):
    date: Date | None = None
    label: str | None = None
    amount: Decimal | None = None  # negative = debit


class StatementPayload(BaseModel):
    kind: Literal["statement"] = "statement"
    account_iban: TextField = TextField()
    period_start: DateField = DateField()
    period_end: DateField = DateField()
    opening_balance: AmountField = AmountField()
    closing_balance: AmountField = AmountField()
    operations: list[StatementOperation] = []


class PayslipPayload(BaseModel):
    kind: Literal["payslip"] = "payslip"
    employee_ref: TextField = TextField()  # pseudonymised employee id, never the name in exports
    period: TextField = TextField()  # YYYY-MM
    gross: AmountField = AmountField()
    employee_contributions: AmountField = AmountField()
    net_before_tax: AmountField = AmountField()
    net_taxable: AmountField = AmountField()


class GenericPayload(BaseModel):
    """Families still simulated or unknown documents: key facts only."""

    kind: Literal["generic"] = "generic"
    title: TextField = TextField()
    effective_date: DateField = DateField()
    end_date: DateField = DateField()
    reference: TextField = TextField()
    summary: str | None = None


Payload = Annotated[
    InvoicePayload | ReceiptPayload | StatementPayload | PayslipPayload | GenericPayload,
    Field(discriminator="kind"),
]


class Check(BaseModel):
    rule: str
    status: Literal["pass", "warn", "fail"]
    detail: str | None = None
    fields: list[str] = []


class SourceInfo(BaseModel):
    channel: Literal["mobile_scan", "file_import", "batch_import", "watched_folder"]
    pages: int
    sha256: str | None = None
    structured: bool = False  # True when values came from Factur-X or a payroll export, not OCR
    filename: str | None = None


class Governance(BaseModel):
    sensitivity: str
    allowed_roles: list[str]
    retention_until: Date | None = None
    legal_hold: bool = False


class ExtractionInfo(BaseModel):
    extractor: str
    llm_model: str | None = None
    run_id: str | None = None
    processed_at: datetime


class LinkRef(BaseModel):
    to_document_id: str
    kind: str
    source: Literal["user", "llm", "rule"] = "rule"
    confirmed: bool = False


class CanonicalDocument(BaseModel):
    schema_version: str = SCHEMA_VERSION
    document_id: str
    version: int = 1
    family: str
    document_type: str
    status: Literal["ready", "needs_review", "duplicate", "failed"]
    source: SourceInfo
    governance: Governance
    parties: list[PartyRef] = []
    document_number: TextField = TextField()
    document_date: DateField = DateField()
    due_date: DateField = DateField()
    currency: str | None = "EUR"
    totals: Totals = Totals()
    payload: Payload = GenericPayload()
    links: list[LinkRef] = []
    checks: list[Check] = []
    extraction: ExtractionInfo

    def party(self, role: str) -> PartyRef | None:
        return next((p for p in self.parties if p.role == role), None)
