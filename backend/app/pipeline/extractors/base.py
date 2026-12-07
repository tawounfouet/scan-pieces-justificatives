from typing import Protocol

from ..draft import Draft


class Extractor(Protocol):
    name: str

    def extract(self, pdf_bytes: bytes, family: str, seed: str) -> Draft:
        """Read one document (an assembled PDF) and return a draft for the given family."""
        ...

    def classify_text(self, pdf_bytes: bytes) -> str:
        """Return the document's text (used to classify it when the user gave no family)."""
        ...
