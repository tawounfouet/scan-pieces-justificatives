"""Factur-X / CII: read the embedded XML instead of running OCR."""

import io
import logging
from datetime import datetime
from decimal import Decimal, InvalidOperation

from lxml import etree

from ..canonical import AmountField, DateField, InvoiceLine, InvoicePayload, PartyRef, TextField, Totals, VatLine
from .draft import Draft

log = logging.getLogger(__name__)

NS = {
    "rsm": "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100",
    "ram": "urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100",
    "udt": "urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100",
}


def extract_xml(pdf_bytes: bytes) -> bytes | None:
    try:
        from facturx import get_xml_from_pdf

        _, xml = get_xml_from_pdf(io.BytesIO(pdf_bytes), check_xsd=False)
        return xml or None
    except Exception:  # not a Factur-X PDF, or unreadable
        return None


def _text(node, path: str) -> str | None:
    found = node.xpath(path, namespaces=NS)
    if not found:
        return None
    value = found[0] if isinstance(found[0], str) else found[0].text
    return value.strip() if value else None


def _dec(node, path: str) -> Decimal | None:
    value = _text(node, path)
    try:
        return Decimal(value) if value is not None else None
    except InvalidOperation:
        return None


def _date(node, path: str):
    value = _text(node, path)
    try:
        return datetime.strptime(value, "%Y%m%d").date() if value else None
    except ValueError:
        return None


def _t(value):
    return TextField(value=value, confidence=1.0, source="facturx") if value else TextField()


def _a(value):
    return AmountField(value=value, confidence=1.0, source="facturx") if value is not None else AmountField()


def _d(value):
    return DateField(value=value, confidence=1.0, source="facturx") if value else DateField()


def parse_cii(xml: bytes, company_siren: str) -> Draft:
    root = etree.fromstring(xml)
    seller = root.xpath("//ram:SellerTradeParty", namespaces=NS)
    buyer = root.xpath("//ram:BuyerTradeParty", namespaces=NS)

    def party(nodes, role):
        if not nodes:
            return None
        n = nodes[0]
        return PartyRef(
            role=role,
            name=_t(_text(n, "ram:Name")),
            siren=_t(_text(n, "ram:SpecifiedLegalOrganization/ram:ID")),
            vat_number=_t(_text(n, "ram:SpecifiedTaxRegistration/ram:ID[@schemeID='VA']")),
        )

    supplier, customer = party(seller, "supplier"), party(buyer, "customer")
    iban = _text(root, "//ram:PayeePartyCreditorFinancialAccount/ram:IBANID")
    if supplier and iban:
        supplier.iban = _t(iban)

    summ = "//ram:SpecifiedTradeSettlementHeaderMonetarySummation"
    vat_lines = [
        VatLine(rate=_dec(t, "ram:RateApplicablePercent") or Decimal(0),
                base=_dec(t, "ram:BasisAmount"), amount=_dec(t, "ram:CalculatedAmount"))
        for t in root.xpath("//ram:ApplicableHeaderTradeSettlement/ram:ApplicableTradeTax", namespaces=NS)
    ]
    lines = [
        InvoiceLine(
            description=_text(li, "ram:SpecifiedTradeProduct/ram:Name"),
            quantity=_dec(li, "ram:SpecifiedLineTradeDelivery/ram:BilledQuantity"),
            unit_price=_dec(li, "ram:SpecifiedLineTradeAgreement/ram:NetPriceProductTradePrice/ram:ChargeAmount"),
            net=_dec(li, "ram:SpecifiedLineTradeSettlement/ram:SpecifiedTradeSettlementLineMonetarySummation/ram:LineTotalAmount"),
            vat_rate=_dec(li, "ram:SpecifiedLineTradeSettlement/ram:ApplicableTradeTax/ram:RateApplicablePercent"),
        )
        for li in root.xpath("//ram:IncludedSupplyChainTradeLineItem", namespaces=NS)
    ]
    issued = bool(supplier and supplier.siren.value == company_siren)
    type_code = _text(root, "//rsm:ExchangedDocument/ram:TypeCode")
    return Draft(
        family="sale" if issued else "purchase",
        document_type="credit_note" if type_code == "381" else "invoice",
        parties=[p for p in (supplier, customer) if p],
        document_number=_t(_text(root, "//rsm:ExchangedDocument/ram:ID")),
        document_date=_d(_date(root, "//rsm:ExchangedDocument/ram:IssueDateTime/udt:DateTimeString")),
        due_date=_d(_date(root, "//ram:SpecifiedTradePaymentTerms/ram:DueDateDateTime/udt:DateTimeString")),
        currency=_text(root, "//ram:InvoiceCurrencyCode") or "EUR",
        totals=Totals(
            net=_a(_dec(root, f"{summ}/ram:TaxBasisTotalAmount")),
            vat_total=_a(_dec(root, f"{summ}/ram:TaxTotalAmount")),
            gross=_a(_dec(root, f"{summ}/ram:GrandTotalAmount")),
            vat=vat_lines,
        ),
        payload=InvoicePayload(direction="issued" if issued else "received", lines=lines),
        extractor="facturx",
        structured=True,
    )


def try_facturx(pdf_bytes: bytes, company_siren: str) -> Draft | None:
    xml = extract_xml(pdf_bytes)
    if not xml:
        return None
    try:
        return parse_cii(xml, company_siren)
    except Exception:
        log.warning("Factur-X XML found but not parseable", exc_info=True)
        return None
