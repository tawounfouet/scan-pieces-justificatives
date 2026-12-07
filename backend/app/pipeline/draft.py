"""What an extractor hands to the rest of the pipeline before checks and governance."""

from typing import Any

from pydantic import BaseModel

from ..canonical import DateField, GenericPayload, PartyRef, Payload, TextField, Totals


class Draft(BaseModel):
    family: str | None = None  # an extractor may confirm or refine the family
    document_type: str = "unknown"
    parties: list[PartyRef] = []
    document_number: TextField = TextField()
    document_date: DateField = DateField()
    due_date: DateField = DateField()
    currency: str | None = "EUR"
    totals: Totals = Totals()
    payload: Payload = GenericPayload()
    text: str = ""  # page text or markdown, used for classification and the LLM
    extractor: str = "none"
    structured: bool = False
    raw: dict[str, Any] = {}
