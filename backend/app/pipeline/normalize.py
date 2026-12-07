"""Normalisation: deterministic enrichment, then (optionally) an LLM to fill the gaps.

The LLM never overwrites a value read with high confidence; it only fills empty fields.
When it disagrees with Document Intelligence on a key field, a check flags it.
"""

import json
import logging
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel

from ..canonical import Check, ReceiptPayload, TextField, VatLine
from ..config import Settings
from .checks import siren_from_fr_vat
from .draft import Draft

log = logging.getLogger(__name__)

CATEGORY_WORDS = {
    "meals": ("restaurant", "brasserie", "cafe", "bistrot", "repas"),
    "lodging": ("hotel", "hôtel", "airbnb", "nuit"),
    "transport": ("taxi", "sncf", "uber", "train", "parking", "peage", "péage"),
    "fuel": ("station", "carburant", "total energies", "esso", "shell"),
}
ALLOWED_RATES = [Decimal("20"), Decimal("10"), Decimal("5.5"), Decimal("2.1")]


def apply_rules(draft: Draft, settings: Settings) -> Draft:
    for party in draft.parties:
        if not party.siren.value and party.vat_number.value:
            siren = siren_from_fr_vat(party.vat_number.value)
            if siren:
                party.siren = TextField(value=siren, confidence=party.vat_number.confidence, source="rule")
    supplier = next((p for p in draft.parties if p.role == "supplier"), None)
    if supplier and supplier.siren.value == settings.company_siren and draft.family == "purchase":
        draft.family = "sale"
        if hasattr(draft.payload, "direction"):
            draft.payload.direction = "issued"

    t = draft.totals
    if not t.vat and t.net.value and t.vat_total.value:
        rate = t.vat_total.value / t.net.value * 100
        nearest = min(ALLOWED_RATES, key=lambda r: abs(r - rate))
        if abs(nearest - rate) < Decimal("0.3"):
            t.vat = [VatLine(rate=nearest, base=t.net.value, amount=t.vat_total.value)]

    if isinstance(draft.payload, ReceiptPayload) and not draft.payload.category.value:
        merchant = (draft.parties[0].name.value or "").lower() if draft.parties else ""
        for category, words in CATEGORY_WORDS.items():
            if any(w in merchant for w in words):
                draft.payload.category = TextField(value=category, confidence=0.75, source="rule")
                break
    return draft


class _Op(BaseModel):
    date: str | None
    label: str | None
    amount: float | None


class LLMEnrichment(BaseModel):
    """Only the fields the LLM is allowed to fill. Unknown values must be null, never guessed."""

    document_type: str | None
    supplier_or_issuer_name: str | None
    siren: str | None
    vat_number: str | None
    document_number: str | None
    document_date: str | None
    due_date: str | None
    total_net: float | None
    total_vat: float | None
    total_gross: float | None
    expense_category: Literal["meals", "lodging", "transport", "fuel", "supplies", "other"] | None
    statement_iban: str | None
    statement_opening_balance: float | None
    statement_closing_balance: float | None
    statement_operations: list[_Op]


PROMPT = (
    "Tu extrais des données d'une pièce justificative française (famille : {family}). "
    "Réponds uniquement avec les valeurs lisibles dans le texte. Si une valeur est absente ou illisible, "
    "mets null : n'invente jamais. Dates au format AAAA-MM-JJ, montants en nombre (débits négatifs).\n\n"
    "Valeurs déjà lues par l'OCR (à ne pas contredire sans raison) :\n{known}\n\nTexte de la pièce :\n{text}"
)


class AzureOpenAINormalizer:
    def __init__(self, settings: Settings):
        from azure.identity import DefaultAzureCredential, get_bearer_token_provider
        from openai import AzureOpenAI

        token_provider = get_bearer_token_provider(DefaultAzureCredential(), "https://cognitiveservices.azure.com/.default")
        self.client = AzureOpenAI(azure_endpoint=settings.azure_openai_endpoint, azure_ad_token_provider=token_provider,
                                  api_version=settings.azure_openai_api_version)
        self.deployment = settings.azure_openai_deployment

    def enrich(self, draft: Draft) -> tuple[Draft, list[Check]]:
        known = draft.model_dump(mode="json", exclude={"text", "raw", "payload"})
        completion = self.client.chat.completions.parse(
            model=self.deployment,
            temperature=0,
            messages=[{"role": "user", "content": PROMPT.format(
                family=draft.family, known=json.dumps(known, ensure_ascii=False)[:6000], text=draft.text[:30000])}],
            response_format=LLMEnrichment,
        )
        out = completion.choices[0].message.parsed
        return (merge(draft, out), disagreements(draft, out)) if out else (draft, [])


def _fill(field, value, conf=0.7, cast=lambda v: v):
    if value is None or field.value is not None:
        return field
    try:
        return field.__class__(value=cast(value), confidence=conf, source="llm")
    except (ValueError, ArithmeticError):
        return field


def merge(draft: Draft, out: LLMEnrichment) -> Draft:
    from datetime import date as _date

    to_dec = lambda v: Decimal(str(v))  # noqa: E731
    to_date = _date.fromisoformat
    if draft.document_type == "unknown" and out.document_type:
        draft.document_type = out.document_type
    draft.document_number = _fill(draft.document_number, out.document_number)
    draft.document_date = _fill(draft.document_date, out.document_date, cast=to_date)
    draft.due_date = _fill(draft.due_date, out.due_date, cast=to_date)
    draft.totals.net = _fill(draft.totals.net, out.total_net, cast=to_dec)
    draft.totals.vat_total = _fill(draft.totals.vat_total, out.total_vat, cast=to_dec)
    draft.totals.gross = _fill(draft.totals.gross, out.total_gross, cast=to_dec)
    if draft.parties:
        p = draft.parties[0]
        p.name = _fill(p.name, out.supplier_or_issuer_name)
        p.siren = _fill(p.siren, out.siren)
        p.vat_number = _fill(p.vat_number, out.vat_number)
    payload = draft.payload
    if payload.kind == "receipt":
        payload.category = _fill(payload.category, out.expense_category)
    if payload.kind == "statement":
        payload.account_iban = _fill(payload.account_iban, out.statement_iban)
        payload.opening_balance = _fill(payload.opening_balance, out.statement_opening_balance, cast=to_dec)
        payload.closing_balance = _fill(payload.closing_balance, out.statement_closing_balance, cast=to_dec)
        if not payload.operations and out.statement_operations:
            from ..canonical import StatementOperation

            payload.operations = [
                StatementOperation(date=to_date(o.date) if o.date else None, label=o.label,
                                   amount=to_dec(o.amount) if o.amount is not None else None)
                for o in out.statement_operations
            ]
    return draft


def disagreements(draft: Draft, out: LLMEnrichment) -> list[Check]:
    """Key fields where the LLM read something different from the OCR."""
    pairs = [("totals.gross", draft.totals.gross, out.total_gross), ("document_number", draft.document_number, out.document_number)]
    checks = []
    for path, field, llm_value in pairs:
        if field.source == "docintel" and field.value is not None and llm_value is not None:
            same = str(field.value).replace(" ", "") == str(llm_value).replace(" ", "") if path == "document_number" \
                else abs(Decimal(str(field.value)) - Decimal(str(llm_value))) <= Decimal("0.01")
            if not same:
                checks.append(Check(rule="ocr_llm_agreement", status="warn", fields=[path],
                                    detail=f"Lecture OCR « {field.value} » ≠ lecture LLM « {llm_value} »"))
    return checks


def get_normalizer(settings: Settings):
    return AzureOpenAINormalizer(settings) if settings.llm == "azure_openai" else None
