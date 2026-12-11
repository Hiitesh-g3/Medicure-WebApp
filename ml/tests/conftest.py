import io
import os
import sys
import uuid

import chromadb
import pytest
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(__file__))
sys.path.insert(0, ROOT)
os.environ.setdefault("EMBEDDING_PROVIDER", "hash")

from rag.embeddings import HashEmbedder  # noqa: E402

LAB_LINES = [
    "Complete Blood Count",
    "Hemoglobin 13.5 g/dL (Ref 12.0 - 16.0)",
    "WBC Count 7200 /uL (Ref 4000 - 11000)",
    "Platelet Count 250000 /uL (Ref 150000 - 450000)",
]


def make_text_pdf(pages):
    import pymupdf

    doc = pymupdf.open()
    for lines in pages:
        page = doc.new_page()
        page.insert_text((50, 72), "\n".join(lines), fontsize=12)
    data = doc.tobytes()
    doc.close()
    return data


def make_image(lines, size=(1100, 400)):
    img = Image.new("RGB", size, "white")
    draw = ImageDraw.Draw(img)
    font = ImageFont.load_default(size=30)
    for i, line in enumerate(lines):
        draw.text((30, 30 + i * 60), line, fill="black", font=font)
    return img


def make_png(lines):
    buf = io.BytesIO()
    make_image(lines).save(buf, "PNG")
    return buf.getvalue()


def make_scanned_pdf(lines):
    import pymupdf

    png = make_png(lines)
    doc = pymupdf.open()
    page = doc.new_page()
    page.insert_image(page.rect, stream=png)
    data = doc.tobytes()
    doc.close()
    return data


@pytest.fixture()
def collection():
    return chromadb.EphemeralClient().get_or_create_collection(
        f"t_{uuid.uuid4().hex}", metadata={"hnsw:space": "cosine"}
    )


@pytest.fixture()
def embedder():
    return HashEmbedder()
