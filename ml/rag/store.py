"""ChromaDB access. Every chunk carries userId and patientId metadata, which retrieval always filters on."""
import os
from typing import List, Optional

import chromadb

from .chunk import Chunk

COLLECTION = "medicure_reports"
_client = None


def get_client():
    """HTTP client in Docker (CHROMA_HOST), on-disk client otherwise."""
    global _client
    if _client is None:
        host = os.getenv("CHROMA_HOST")
        if host:
            _client = chromadb.HttpClient(host=host, port=int(os.getenv("CHROMA_PORT", "8000")))
        else:
            _client = chromadb.PersistentClient(path=os.getenv("CHROMA_PATH", "chroma_data"))
    return _client


def get_collection(client=None):
    return (client or get_client()).get_or_create_collection(
        COLLECTION, metadata={"hnsw:space": "cosine"}
    )


def _require_owner(user_id: str, patient_id: str) -> None:
    if not user_id or not patient_id:
        raise ValueError("user_id and patient_id are required")


def add_chunks(
    collection,
    *,
    user_id: str,
    patient_id: str,
    report_id: str,
    report_name: str,
    report_date: Optional[str],
    chunks: List[Chunk],
    embeddings: List[List[float]],
) -> int:
    _require_owner(user_id, patient_id)
    if not chunks:
        return 0
    collection.upsert(
        ids=[f"{report_id}:{c.index}" for c in chunks],
        documents=[c.text for c in chunks],
        embeddings=embeddings,
        metadatas=[
            {
                "userId": user_id,
                "patientId": patient_id,
                "reportId": report_id,
                "reportName": report_name,
                "page": c.page,
                "chunkIndex": c.index,
                "reportDate": report_date or "",
            }
            for c in chunks
        ],
    )
    return len(chunks)


def delete_report(collection, *, user_id: str, patient_id: str, report_id: str) -> None:
    _require_owner(user_id, patient_id)
    collection.delete(
        where={
            "$and": [
                {"userId": user_id},
                {"patientId": patient_id},
                {"reportId": report_id},
            ]
        }
    )


def get_report_chunks(collection, *, user_id: str, patient_id: str, report_id: str):
    """All chunks of one report for its owner, in reading order."""
    _require_owner(user_id, patient_id)
    res = collection.get(
        where={
            "$and": [
                {"userId": user_id},
                {"patientId": patient_id},
                {"reportId": report_id},
            ]
        },
        include=["documents", "metadatas"],
    )
    rows = sorted(
        zip(res["documents"], res["metadatas"]), key=lambda r: r[1]["chunkIndex"]
    )
    return [{"text": d, **m} for d, m in rows]
