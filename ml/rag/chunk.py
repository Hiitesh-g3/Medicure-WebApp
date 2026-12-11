"""Token-aware chunking with overlap. Chunks never cross a page boundary, so page numbers stay exact."""
import re
from dataclasses import dataclass
from typing import List

from .extract import Page

# Approximate model tokens: words and individual punctuation marks.
_TOKEN = re.compile(r"\w+|[^\w\s]")


@dataclass
class Chunk:
    text: str
    page: int
    index: int  # position within the whole report, starting at 0


def count_tokens(text: str) -> int:
    return len(_TOKEN.findall(text))


def chunk_pages(pages: List[Page], max_tokens: int = 220, overlap: int = 40) -> List[Chunk]:
    if max_tokens <= 0 or not 0 <= overlap < max_tokens:
        raise ValueError("overlap must be smaller than max_tokens")
    step = max_tokens - overlap
    chunks: List[Chunk] = []
    for page in pages:
        spans = [m.span() for m in _TOKEN.finditer(page.text)]
        if not spans:
            continue
        start = 0
        while start < len(spans):
            end = min(start + max_tokens, len(spans))
            text = page.text[spans[start][0] : spans[end - 1][1]].strip()
            if text:
                chunks.append(Chunk(text=text, page=page.page, index=len(chunks)))
            if end == len(spans):
                break
            start += step
    return chunks
