"""Embedding providers. Default is a local model so report text never leaves the machine."""
import hashlib
import math
import os
import re
from typing import List, Protocol


class Embedder(Protocol):
    name: str
    default_min_score: float

    def embed(self, texts: List[str]) -> List[List[float]]: ...


_STOPWORDS = frozenset(
    "a an and are as at be by for from has have how i in is it me my of on or the to was what when "
    "where which who why with you your value values".split()
)


class HashEmbedder:
    """Deterministic bag-of-words hashing embedder. No model download; used in tests and as an offline fallback."""

    name = "hash"
    default_min_score = 0.1

    def __init__(self, dim: int = 384):
        self.dim = dim

    def embed(self, texts: List[str]) -> List[List[float]]:
        out = []
        for text in texts:
            vec = [0.0] * self.dim
            for word in re.findall(r"\w+", text.lower()):
                if word in _STOPWORDS:
                    continue
                h = int(hashlib.md5(word.encode()).hexdigest(), 16)
                vec[h % self.dim] += 1.0 if (h >> 64) & 1 else -1.0
            norm = math.sqrt(sum(v * v for v in vec)) or 1.0
            out.append([v / norm for v in vec])
        return out


class FastEmbedEmbedder:
    """Local ONNX embeddings (no torch). Downloads the model once on first use."""

    def __init__(self, model: str):
        from fastembed import TextEmbedding

        self.name = f"fastembed:{model}"
        # BGE cosine scores are compressed (unrelated text still scores ~0.4); tune with RETRIEVAL_MIN_SCORE
        self.default_min_score = 0.5
        self._model = TextEmbedding(model_name=model)

    def embed(self, texts: List[str]) -> List[List[float]]:
        return [list(map(float, v)) for v in self._model.embed(texts)]


class SentenceTransformerEmbedder:
    def __init__(self, model: str):
        from sentence_transformers import SentenceTransformer

        self.name = f"sentence-transformers:{model}"
        self.default_min_score = 0.35
        self._model = SentenceTransformer(model)

    def embed(self, texts: List[str]) -> List[List[float]]:
        return self._model.encode(texts, normalize_embeddings=True).tolist()


_cached = None


def get_embedder() -> Embedder:
    """Chosen by EMBEDDING_PROVIDER: fastembed (default), sentence-transformers or hash."""
    global _cached
    if _cached is not None:
        return _cached
    provider = os.getenv("EMBEDDING_PROVIDER", "fastembed").lower()
    model = os.getenv("EMBEDDING_MODEL", "BAAI/bge-small-en-v1.5")
    if provider == "hash":
        _cached = HashEmbedder()
    elif provider == "fastembed":
        _cached = FastEmbedEmbedder(model)
    elif provider in ("sentence-transformers", "sentence_transformers"):
        _cached = SentenceTransformerEmbedder(model)
    else:
        raise ValueError(f"Unknown EMBEDDING_PROVIDER: {provider}")
    return _cached
