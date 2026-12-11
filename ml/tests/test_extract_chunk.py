import pytest

from conftest import LAB_LINES, make_png, make_scanned_pdf, make_text_pdf
from rag.chunk import chunk_pages, count_tokens
from rag.clean import clean_text
from rag.extract import Page, UnsupportedDocument, extract_pages


def test_text_pdf_keeps_page_numbers():
    pdf = make_text_pdf([LAB_LINES, ["Lipid Profile", "Total Cholesterol 190 mg/dL"]])
    pages = extract_pages(pdf)
    assert [p.page for p in pages] == [1, 2]
    assert "Hemoglobin 13.5" in pages[0].text
    assert "Cholesterol" in pages[1].text
    assert not any(p.ocr for p in pages)


def test_scanned_pdf_falls_back_to_ocr():
    pages = extract_pages(make_scanned_pdf(LAB_LINES))
    assert pages[0].ocr is True
    assert "hemoglobin" in pages[0].text.lower()


def test_image_report_is_ocrd():
    pages = extract_pages(make_png(LAB_LINES))
    assert "hemoglobin" in pages[0].text.lower()


def test_type_is_detected_from_bytes_not_name():
    with pytest.raises(UnsupportedDocument):
        extract_pages(b"MZ this is an executable, not a report")


def test_corrupt_pdf_is_rejected():
    with pytest.raises(UnsupportedDocument):
        extract_pages(b"%PDF-1.4 garbage that is not a pdf")


def test_clean_text_normalizes_but_keeps_lines():
    raw = "Hemo-\nglobin   13.5\x00 g/dL\n\n\n\nWBC\t7200"
    out = clean_text(raw)
    assert "Hemoglobin 13.5" in out
    assert "\n\nWBC 7200" in out


def test_chunks_respect_size_overlap_and_pages():
    words = " ".join(f"w{i}" for i in range(500))
    pages = [Page(1, words), Page(2, "short page text")]
    chunks = chunk_pages(pages, max_tokens=100, overlap=20)
    p1 = [c for c in chunks if c.page == 1]
    assert all(count_tokens(c.text) <= 100 for c in chunks)
    assert len(p1) == 6  # ceil((500 - 20) / 80)
    # consecutive chunks overlap by 20 tokens
    assert p1[0].text.split()[-20:] == p1[1].text.split()[:20]
    assert [c.index for c in chunks] == list(range(len(chunks)))
    assert chunks[-1].page == 2 and chunks[-1].text == "short page text"


def test_invalid_overlap_is_rejected():
    with pytest.raises(ValueError):
        chunk_pages([Page(1, "a b c")], max_tokens=10, overlap=10)
