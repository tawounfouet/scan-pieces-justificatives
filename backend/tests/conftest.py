import io
import os
import tempfile

# Configure before the app is imported (settings are cached at import time).
_tmp = tempfile.mkdtemp(prefix="scan-tests-")
os.environ.update({
    "APP_ENV": "test",
    "DATABASE_URL": f"sqlite:///{_tmp}/test.db",
    "LOCAL_STORAGE_DIR": f"{_tmp}/blobs",
    "PUBLIC_BASE_URL": "http://testserver",
    "INLINE_WORKER": "true",
    "COMPANY_SIREN": "732829320",
})

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402

from app.main import app  # noqa: E402


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as c:
        yield c


def auth(user="thomas", roles="Reviewer,Tech", name="Thomas"):
    return {"Authorization": f"Bearer dev:{user}:{roles}:{name}"}


def photo(seed: int = 0) -> bytes:
    img = Image.new("RGB", (800, 1100), (245, 243, 238))
    d = ImageDraw.Draw(img)
    d.text((60, 60), f"FACTURE n {seed}", fill=(20, 20, 20))
    d.rectangle((60, 200 + seed % 50, 700, 230 + seed % 50), fill=(200, 196, 188))
    out = io.BytesIO()
    img.save(out, "JPEG")
    return out.getvalue()


def text_pdf(lines: list[str]) -> bytes:
    """A small native PDF with a real text layer (no external dependency)."""
    content = "BT /F1 12 Tf 50 780 Td 16 TL " + " ".join(
        f"({line.replace('(', '').replace(')', '')}) Tj T*" for line in lines) + " ET"
    content_b = content.encode("latin-1")
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length " + str(len(content_b)).encode() + b" >>\nstream\n" + content_b + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    ]
    out, offsets = io.BytesIO(), []
    out.write(b"%PDF-1.4\n")
    for i, obj in enumerate(objs, start=1):
        offsets.append(out.tell())
        out.write(f"{i} 0 obj\n".encode() + obj + b"\nendobj\n")
    xref = out.tell()
    out.write(f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode())
    for off in offsets:
        out.write(f"{off:010d} 00000 n \n".encode())
    out.write(f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode())
    return out.getvalue()


def upload_and_submit(client, files: list[bytes], content_type="image/jpeg", family="auto", headers=None,
                      filename=None, channel="mobile_scan"):
    headers = headers or auth()
    r = client.post("/v1/documents", json={"family_hint": family, "pages": len(files), "content_type": content_type,
                                           "filename": filename, "channel": channel}, headers=headers)
    assert r.status_code == 201, r.text
    body = r.json()
    for target, data in zip(body["uploads"], files, strict=True):
        put = client.put(target["url"].replace("http://testserver", ""), content=data, headers=target["headers"])
        assert put.status_code == 201, put.text
    r = client.post(f"/v1/documents/{body['document_id']}/submit", headers=headers)
    assert r.status_code == 202, r.text
    return body["document_id"]
