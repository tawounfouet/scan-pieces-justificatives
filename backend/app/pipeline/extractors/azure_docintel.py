"""Azure AI Document Intelligence (API v4.0 GA) extractor, authenticated by managed identity."""

from datetime import date
from decimal import Decimal
from typing import Any

from ...canonical import (
    AmountField,
    BBox,
    DateField,
    GenericPayload,
    InvoiceLine,
    InvoicePayload,
    PartyRef,
    ReceiptPayload,
    TextField,
    Totals,
    VatLine,
)
from ...families import family_def
from ..draft import Draft


class AzureDocIntelExtractor:
    name = "azure-docintel"

    def __init__(self, endpoint: str):
        from azure.ai.documentintelligence import DocumentIntelligenceClient
        from azure.identity import DefaultAzureCredential

        self.client = DocumentIntelligenceClient(endpoint, DefaultAzureCredential())

    def _analyze(self, model_id: str, pdf_bytes: bytes):
        poller = self.client.begin_analyze_document(
            model_id, body=pdf_bytes, content_type="application/pdf", output_content_format="markdown", locale="fr-FR"
        )
        return poller.result()

    def classify_text(self, pdf_bytes: bytes) -> str:
        return self._analyze("prebuilt-layout", pdf_bytes).content or ""

    def extract(self, pdf_bytes: bytes, family: str, seed: str) -> Draft:
        model_id = family_def(family).docintel_model or "prebuilt-layout"
        result = self._analyze(model_id, pdf_bytes)
        pages = {p.page_number: (p.width or 1, p.height or 1) for p in (result.pages or [])}
        fields: dict[str, Any] = result.documents[0].fields if result.documents else {}
        conv = _Converter(pages)
        if model_id == "prebuilt-invoice":
            draft = conv.invoice(fields, family)
        elif model_id == "prebuilt-receipt":
            draft = conv.receipt(fields, family)
        else:
            draft = Draft(family=family, payload=GenericPayload())  # layout: the LLM structures it
        draft.text = result.content or ""
        draft.extractor = f"{self.name}:{model_id}"
        draft.raw = result.as_dict()
        return draft


class _Converter:
    def __init__(self, pages: dict[int, tuple[float, float]]):
        self.pages = pages

    def bbox(self, f) -> BBox | None:
        regions = getattr(f, "bounding_regions", None)
        if not regions:
            return None
        r = regions[0]
        w, h = self.pages.get(r.page_number, (1, 1))
        xs, ys = r.polygon[0::2], r.polygon[1::2]
        return BBox(page=r.page_number, x0=min(xs) / w, y0=min(ys) / h, x1=max(xs) / w, y1=max(ys) / h)

    def text(self, fields, name) -> TextField:
        f = fields.get(name)
        if f is None:
            return TextField()
        value = f.value_string or f.content
        return TextField(value=value, confidence=f.confidence, source="docintel", bbox=self.bbox(f))

    def date(self, fields, name) -> DateField:
        f = fields.get(name)
        if f is None or not isinstance(f.value_date, date):
            return DateField()
        return DateField(value=f.value_date, confidence=f.confidence, source="docintel", bbox=self.bbox(f))

    def amount(self, fields, name) -> AmountField:
        f = fields.get(name)
        if f is None:
            return AmountField()
        value = f.value_currency.amount if f.value_currency else f.value_number
        if value is None:
            return AmountField()
        return AmountField(value=Decimal(str(value)), confidence=f.confidence, source="docintel", bbox=self.bbox(f))

    def invoice(self, fields, family: str) -> Draft:
        supplier = PartyRef(
            role="supplier", name=self.text(fields, "VendorName"), vat_number=self.text(fields, "VendorTaxId"),
        )
        details = fields.get("PaymentDetails")
        if details and details.value_array:
            first = details.value_array[0].value_object or {}
            if first.get("IBAN"):
                supplier.iban = self.text(first, "IBAN")
        customer = PartyRef(role="customer", name=self.text(fields, "CustomerName"), vat_number=self.text(fields, "CustomerTaxId"))
        lines = []
        items = fields.get("Items")
        for item in (items.value_array if items and items.value_array else []):
            o = item.value_object or {}
            lines.append(InvoiceLine(
                description=self.text(o, "Description").value,
                quantity=Decimal(str(o["Quantity"].value_number)) if o.get("Quantity") and o["Quantity"].value_number is not None else None,
                unit_price=self.amount(o, "UnitPrice").value,
                net=self.amount(o, "Amount").value,
            ))
        vat_lines = []
        tax = fields.get("TaxDetails")
        for t in (tax.value_array if tax and tax.value_array else []):
            o = t.value_object or {}
            rate = o.get("Rate")
            if rate and rate.value_string:
                try:
                    vat_lines.append(VatLine(rate=Decimal(rate.value_string.strip("% ").replace(",", ".")),
                                             base=self.amount(o, "NetAmount").value, amount=self.amount(o, "Amount").value))
                except ArithmeticError:
                    pass
        return Draft(
            family=family,
            document_type="invoice",
            parties=[supplier] + ([customer] if customer.name.value else []),
            document_number=self.text(fields, "InvoiceId"),
            document_date=self.date(fields, "InvoiceDate"),
            due_date=self.date(fields, "DueDate"),
            totals=Totals(net=self.amount(fields, "SubTotal"), vat_total=self.amount(fields, "TotalTax"),
                          gross=self.amount(fields, "InvoiceTotal"), vat=vat_lines),
            payload=InvoicePayload(direction="issued" if family == "sale" else "received", lines=lines,
                                   payment_terms=self.text(fields, "PaymentTerm").value),
        )

    def receipt(self, fields, family: str) -> Draft:
        total, tax = self.amount(fields, "Total"), self.amount(fields, "TotalTax")
        net = AmountField(value=total.value - tax.value, confidence=min(total.confidence or 0, tax.confidence or 0),
                          source="docintel") if total.value is not None and tax.value is not None else AmountField()
        return Draft(
            family=family,
            document_type="receipt",
            parties=[PartyRef(role="merchant", name=self.text(fields, "MerchantName"))],
            document_date=self.date(fields, "TransactionDate"),
            totals=Totals(net=net, vat_total=tax, gross=total),
            payload=ReceiptPayload(recoverable_vat=tax),
        )
