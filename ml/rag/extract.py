"""Text extraction for medical reports: PDFs (text layer, OCR for scanned pages) and images."""
import io
from dataclasses import dataclass
from typing import List

import pytesseract
from PIL import Image, ImageOps

MIN_TEXT_CHARS = 30  # fewer characters than this on a PDF page means it is probably a scan
OCR_DPI = 200


@dataclass
class Page:
    page: int  # 1-based
    text: str
    ocr: bool = False


class UnsupportedDocument(ValueError):
    pass


def _ocr_image(img: Image.Image) -> str:
    gray = ImageOps.autocontrast(ImageOps.grayscale(img))
    return pytesseract.image_to_string(gray, config="--psm 6")


def detect_kind(data: bytes) -> str:
    """Identify the document type from magic bytes, not from the file name."""
    if data.startswith(b"%PDF"):
        return "pdf"
    if data.startswith(b"\xff\xd8\xff") or data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image"
    raise UnsupportedDocument("Only PDF, JPG and PNG reports are supported.")


def extract_pages(data: bytes) -> List[Page]:
    kind = detect_kind(data)
    if kind == "image":
        with Image.open(io.BytesIO(data)) as img:
            return [Page(page=1, text=_ocr_image(img.convert("RGB")), ocr=True)]

    import pymupdf  # imported lazily: only PDFs need it

    pages: List[Page] = []
    try:
        doc = pymupdf.open(stream=data, filetype="pdf")
    except Exception as exc:  # corrupt or encrypted file
        raise UnsupportedDocument(f"Could not open the PDF: {exc}") from exc
    with doc:
        if doc.needs_pass:
            raise UnsupportedDocument("Password-protected PDFs are not supported.")
        for index, page in enumerate(doc, start=1):
            text = page.get_text("text") or ""
            used_ocr = False
            if len(text.strip()) < MIN_TEXT_CHARS:
                pix = page.get_pixmap(dpi=OCR_DPI)
                img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
                text = _ocr_image(img)
                used_ocr = True
            pages.append(Page(page=index, text=text, ocr=used_ocr))
    return pages
