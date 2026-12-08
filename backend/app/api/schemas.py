"""API request/response models (the canonical result itself is app.canonical.CanonicalDocument)."""

from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from ..canonical import CanonicalDocument

DocumentStatus = Literal["draft", "uploaded", "processing", "ready", "needs_review", "duplicate", "failed"]
Channel = Literal["mobile_scan", "file_import", "batch_import", "watched_folder"]


class DocumentCreate(BaseModel):
    family_hint: str = Field("auto", description="Famille choisie par l'utilisateur, ou 'auto'")
    channel: Channel = "mobile_scan"
    pages: int = Field(1, ge=1, le=50)
    content_type: Literal["image/jpeg", "application/pdf"] = "image/jpeg"
    filename: str | None = None


class UploadTarget(BaseModel):
    page: int
    url: str
    method: str
    headers: dict[str, str]
    expires_at: datetime


class DocumentCreated(BaseModel):
    document_id: str
    uploads: list[UploadTarget]


class DocumentSummary(BaseModel):
    id: str
    status: DocumentStatus
    family: str | None
    family_label: str | None
    document_type: str | None
    channel: Channel
    sensitivity: str
    restricted: bool
    title: str
    subtitle: str
    amount: str | None
    page_count: int
    version: int
    created_at: datetime
    duplicate_of: str | None = None


class DocumentPage(BaseModel):
    items: list[DocumentSummary]
    total: int


class DocumentDetail(DocumentSummary):
    error: str | None = None
    result: CanonicalDocument | None = None


class FieldPatch(BaseModel):
    """Field path → new value, e.g. {"due_date": "2026-12-28", "totals.gross": "1500.00"}."""

    fields: dict[str, Any]


class PageUrl(BaseModel):
    page: int
    url: str


class DeliveryOut(BaseModel):
    target: str
    label: str
    status: Literal["pending", "delivered", "linked", "failed", "not_applicable", "waiting_validation"]
    detail: str | None
    external_ref: str | None
    version: int | None
    updated_at: datetime | None


class HistoryItem(BaseModel):
    at: datetime
    label: str
    actor: str


class Journey(BaseModel):
    document_id: str
    version: int
    channel: Channel
    pages: int
    family: str | None
    sensitivity: str
    retention_until: date | None
    duplicate_of: str | None
    deliveries: list[DeliveryOut]
    history: list[HistoryItem]


class DeliveryReport(BaseModel):
    status: Literal["delivered", "linked", "failed"]
    external_ref: str | None = None
    detail: str | None = None


class FamilyOut(BaseModel):
    id: str
    label: str
    sensitivity: str
    phase: str
    real_extraction: bool
    accessible: bool
    document_types: list[str]
    targets: dict[str, str]


class ExportRequest(BaseModel):
    ids: list[str] = Field(default_factory=list, max_length=500)
    dialect: Literal["fr", "rfc4180"] = "fr"


class ImportRowResult(BaseModel):
    employee_ref: str
    period: str
    document_id: str | None
    status: str
    detail: str | None = None


class PayrollImportResult(BaseModel):
    created: int
    rows: list[ImportRowResult]


class Me(BaseModel):
    id: str
    name: str
    roles: list[str]


class BulkIds(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=1000)


class BulkItem(BaseModel):
    id: str
    ok: bool
    detail: str | None = None


class BulkResult(BaseModel):
    validated: int
    items: list[BulkItem]


class Reclassify(BaseModel):
    family: str


class MarkDuplicate(BaseModel):
    of: str
