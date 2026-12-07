"""JSON and CSV exports. Two CSV files: one row per document, one row per line."""

import csv
import io
import json
import zipfile
from decimal import Decimal, InvalidOperation
from typing import Literal

Dialect = Literal["fr", "rfc4180"]

DOCUMENT_COLUMNS = [
    "document_id", "version", "family", "document_type", "status", "channel", "party_role", "party_name",
    "party_siren", "document_number", "document_date", "due_date", "currency", "net", "vat", "gross",
    "min_confidence", "sensitivity",
]
LINE_COLUMNS = ["document_id", "line_no", "line_kind", "date", "description", "quantity", "unit_price",
                "net", "vat_rate", "amount"]
KEY_FIELDS = ("document_number", "document_date", "due_date")


def _v(field: dict | None):
    return (field or {}).get("value")


def _num(value, dialect: Dialect) -> str:
    if value in (None, ""):
        return ""
    try:
        text = f"{Decimal(str(value)):.2f}" if not isinstance(value, int) else str(value)
    except InvalidOperation:
        return str(value)
    return text.replace(".", ",") if dialect == "fr" else text


def min_confidence(result: dict) -> float | None:
    confs = [result.get(k, {}).get("confidence") for k in KEY_FIELDS]
    confs += [result.get("totals", {}).get(k, {}).get("confidence") for k in ("net", "gross")]
    confs += [p.get("name", {}).get("confidence") for p in result.get("parties", [])]
    values = [c for c in confs if isinstance(c, (int, float))]
    return round(min(values), 2) if values else None


def document_row(result: dict, dialect: Dialect) -> list[str]:
    party = next(iter(result.get("parties", [])), {})
    if result.get("family") == "payroll":
        party = {"role": "employee", "name": {"value": result.get("payload", {}).get("employee_ref", {}).get("value")}}
    totals = result.get("totals", {})
    return [
        result["document_id"], str(result.get("version", "")), result.get("family", ""), result.get("document_type", ""),
        result.get("status", ""), result.get("source", {}).get("channel", ""), party.get("role", ""),
        _v(party.get("name")) or "", _v(party.get("siren")) or "", _v(result.get("document_number")) or "",
        _v(result.get("document_date")) or "", _v(result.get("due_date")) or "", result.get("currency") or "",
        _num(_v(totals.get("net")), dialect), _num(_v(totals.get("vat_total")), dialect),
        _num(_v(totals.get("gross")), dialect), _num(min_confidence(result), dialect),
        result.get("governance", {}).get("sensitivity", ""),
    ]


def line_rows(result: dict, dialect: Dialect) -> list[list[str]]:
    payload, rows = result.get("payload", {}), []
    if payload.get("kind") == "invoice":
        for i, line in enumerate(payload.get("lines", []), start=1):
            rows.append([result["document_id"], str(i), "invoice_line", "", line.get("description") or "",
                         _num(line.get("quantity"), dialect), _num(line.get("unit_price"), dialect),
                         _num(line.get("net"), dialect), _num(line.get("vat_rate"), dialect), _num(line.get("net"), dialect)])
    elif payload.get("kind") == "statement":
        for i, op in enumerate(payload.get("operations", []), start=1):
            rows.append([result["document_id"], str(i), "bank_operation", op.get("date") or "", op.get("label") or "",
                         "", "", "", "", _num(op.get("amount"), dialect)])
    return rows


def to_csv(header: list[str], rows: list[list[str]], dialect: Dialect) -> bytes:
    out = io.StringIO()
    writer = csv.writer(out, delimiter=";" if dialect == "fr" else ",", lineterminator="\r\n")
    writer.writerow(header)
    writer.writerows(rows)
    text = out.getvalue()
    # Excel (French locale) needs a BOM to read UTF-8 accents correctly.
    return ("﻿" + text).encode("utf-8") if dialect == "fr" else text.encode("utf-8")


def documents_csv(results: list[dict], dialect: Dialect = "fr") -> bytes:
    return to_csv(DOCUMENT_COLUMNS, [document_row(r, dialect) for r in results], dialect)


def lines_csv(results: list[dict], dialect: Dialect = "fr") -> bytes:
    return to_csv(LINE_COLUMNS, [row for r in results for row in line_rows(r, dialect)], dialect)


def to_json(result: dict) -> bytes:
    return json.dumps(result, ensure_ascii=False, indent=2).encode("utf-8")


def zip_bundle(results: list[dict], dialect: Dialect = "fr") -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("documents.csv", documents_csv(results, dialect))
        z.writestr("lines.csv", lines_csv(results, dialect))
        for r in results:
            z.writestr(f"json/{r['document_id']}.json", to_json(r))
    return buf.getvalue()
