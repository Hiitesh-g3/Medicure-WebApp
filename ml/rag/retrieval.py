"""The ONLY place that queries the vector store for answers.

`retrieve` has keyword-only, mandatory user_id and patient_id and always applies them as a
metadata filter, so a query without an owner cannot be expressed.
"""
from dataclasses import dataclass
from typing import List, Optional, Sequence

@dataclass
class Retrieved:
    text: str
    score: float  # cosine similarity, higher is better
    report_id: str
    report_name: str
    page: int
    chunk_index: int
    report_date: str


def retrieve(
    collection,
    embedder,
    query: str,
    *,
    user_id: str,
    patient_id: str,
    k: int = 5,
    report_ids: Optional[Sequence[str]] = None,
    min_score: Optional[float] = None,
) -> List[Retrieved]:
    if not user_id or not patient_id:
        raise ValueError("user_id and patient_id are required for retrieval")
    if not query.strip():
        return []

    if min_score is None:
        min_score = embedder.default_min_score

    clauses = [{"userId": user_id}, {"patientId": patient_id}]
    if report_ids:
        clauses.append({"reportId": {"$in": list(report_ids)}})

    res = collection.query(
        query_embeddings=embedder.embed([query]),
        n_results=k,
        where={"$and": clauses},
        include=["documents", "metadatas", "distances"],
    )
    found: List[Retrieved] = []
    for doc, meta, dist in zip(res["documents"][0], res["metadatas"][0], res["distances"][0]):
        score = 1.0 - float(dist)
        if score < min_score:
            continue
        found.append(
            Retrieved(
                text=doc,
                score=round(score, 4),
                report_id=meta["reportId"],
                report_name=meta.get("reportName", ""),
                page=int(meta["page"]),
                chunk_index=int(meta["chunkIndex"]),
                report_date=meta.get("reportDate", ""),
            )
        )
    return found
