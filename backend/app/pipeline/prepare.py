"""Turn uploaded pages into one PDF, page previews and a fingerprint."""

import hashlib
import io
from dataclasses import dataclass

from PIL import Image, ImageOps


@dataclass
class Prepared:
    pdf: bytes
    sha256: str
    previews: list[bytes]  # one JPEG per page, for the app's preview screen
    page_count: int
    text: str  # embedded text of a native PDF ("" for photos)


def _jpeg(img: Image.Image, max_side: int = 1600) -> bytes:
    img = img.convert("RGB")
    img.thumbnail((max_side, max_side))
    out = io.BytesIO()
    img.save(out, "JPEG", quality=85)
    return out.getvalue()


def from_images(images: list[bytes]) -> Prepared:
    pils = [ImageOps.exif_transpose(Image.open(io.BytesIO(b))).convert("RGB") for b in images]
    pdf = io.BytesIO()
    pils[0].save(pdf, "PDF", save_all=True, append_images=pils[1:], resolution=200)
    digest = hashlib.sha256(b"".join(images)).hexdigest()
    return Prepared(pdf=pdf.getvalue(), sha256=digest, previews=[_jpeg(p) for p in pils], page_count=len(pils), text="")


def from_pdf(data: bytes, max_preview_pages: int = 20) -> Prepared:
    import pypdfium2 as pdfium
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(data))
    text = "\n".join((page.extract_text() or "") for page in reader.pages[:50])
    doc = pdfium.PdfDocument(data)
    previews = []
    for i in range(min(len(doc), max_preview_pages)):
        previews.append(_jpeg(doc[i].render(scale=1.5).to_pil()))
    return Prepared(pdf=data, sha256=hashlib.sha256(data).hexdigest(), previews=previews,
                    page_count=len(doc), text=text.strip())
