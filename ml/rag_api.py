"""Report ingestion, retrieval-augmented chat and summarization. Internal API: requires the shared token."""
import os
from typing import List, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

from ai.llm_provider import LLMError, get_provider
from rag import store
from rag.answer import answer_question, summarize_conversation
from rag.chunk import chunk_pages
from rag.clean import clean_text
from rag.embeddings import get_embedder
from rag.memory import extract_with_llm, parse_lab_values
from rag.extract import Page, UnsupportedDocument, extract_pages
from security import owner_from_headers, verify_internal_token

router = APIRouter(dependencies=[Depends(verify_internal_token)])

MAX_REPORT_BYTES = int(os.getenv("MAX_REPORT_BYTES", str(20 * 1024 * 1024)))


# Dependencies are functions so tests can override them.
def get_collection():
    return store.get_collection()


def get_embedder_dep():
    return get_embedder()


def get_provider_dep():
    try:
        return get_provider()
    except LLMError as exc:
        raise HTTPException(status_code=503, detail=str(exc))


class ChatMessage(BaseModel):
    role: str = Field(pattern="^(user|assistant)$")
    content: str = Field(max_length=8000)


class AnswerRequest(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    history: List[ChatMessage] = []
    summary: str = Field(default="", max_length=4000)
    memories: List[dict] = []
    report_ids: Optional[List[str]] = None


class SummarizeRequest(BaseModel):
    previous: str = Field(default="", max_length=4000)
    messages: List[ChatMessage]


@router.get("/provider")
def provider_info():
    """Reports which model answers, so the UI never claims Med-Gemma while Gemini is active."""
    choice = os.getenv("LLM_PROVIDER", "gemini").lower()
    return {"provider": choice, "is_medgemma": choice == "medgemma"}


@router.post("/reports/ingest")
async def ingest_report(
    file: UploadFile = File(...),
    report_id: str = Form(..., max_length=64),
    report_name: str = Form("report", max_length=200),
    report_date: Optional[str] = Form(None, max_length=32),
    owner: tuple = Depends(owner_from_headers),
    collection=Depends(get_collection),
    embedder=Depends(get_embedder_dep),
):
    user_id, patient_id = owner
    data = await file.read()
    if len(data) > MAX_REPORT_BYTES:
        raise HTTPException(status_code=413, detail="Report is too large.")
    try:
        raw_pages = extract_pages(data)
    except UnsupportedDocument as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    pages = [Page(p.page, clean_text(p.text), p.ocr) for p in raw_pages]
    chunks = chunk_pages(
        pages,
        max_tokens=int(os.getenv("CHUNK_TOKENS", "220")),
        overlap=int(os.getenv("CHUNK_OVERLAP", "40")),
    )
    if not chunks:
        raise HTTPException(status_code=422, detail="No readable text was found in this report.")

    # replace any earlier version of the same report, then store with owner metadata
    store.delete_report(collection, user_id=user_id, patient_id=patient_id, report_id=report_id)
    stored = store.add_chunks(
        collection,
        user_id=user_id,
        patient_id=patient_id,
        report_id=report_id,
        report_name=report_name,
        report_date=report_date,
        chunks=chunks,
        embeddings=embedder.embed([c.text for c in chunks]),
    )
    return {
        "reportId": report_id,
        "pages": len(pages),
        "ocrPages": sum(1 for p in pages if p.ocr),
        "chunks": stored,
    }


@router.delete("/reports/{report_id}")
def delete_report(
    report_id: str,
    owner: tuple = Depends(owner_from_headers),
    collection=Depends(get_collection),
):
    user_id, patient_id = owner
    store.delete_report(collection, user_id=user_id, patient_id=patient_id, report_id=report_id)
    return {"deleted": report_id}


@router.post("/chat/answer")
def chat_answer(
    body: AnswerRequest,
    owner: tuple = Depends(owner_from_headers),
    collection=Depends(get_collection),
    embedder=Depends(get_embedder_dep),
    provider=Depends(get_provider_dep),
):
    user_id, patient_id = owner
    try:
        return answer_question(
            collection=collection,
            embedder=embedder,
            provider=provider,
            user_id=user_id,
            patient_id=patient_id,
            question=body.question,
            memories=body.memories,
            history=[m.model_dump() for m in body.history],
            summary=body.summary,
            report_ids=body.report_ids,
            k=int(os.getenv("RETRIEVAL_K", "5")),
            min_score=float(os.environ["RETRIEVAL_MIN_SCORE"]) if os.getenv("RETRIEVAL_MIN_SCORE") else None,
        )
    except LLMError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail="The language model failed to answer.") from exc


@router.post("/chat/summarize")
def chat_summarize(
    body: SummarizeRequest,
    owner: tuple = Depends(owner_from_headers),
    provider=Depends(get_provider_dep),
):
    summary = summarize_conversation(provider, body.previous, [m.model_dump() for m in body.messages])
    return {"summary": summary}


class ReportMemoryRequest(BaseModel):
    report_id: str = Field(max_length=64)
    use_llm: bool = True


class MessageMemoryRequest(BaseModel):
    text: str = Field(min_length=1, max_length=2000)


@router.post("/memory/extract-report")
def extract_report_memories(
    body: ReportMemoryRequest,
    owner: tuple = Depends(owner_from_headers),
    collection=Depends(get_collection),
):
    """Memory candidates from one of the caller's reports. Reads only chunks owned by the caller."""
    user_id, patient_id = owner
    chunks = store.get_report_chunks(collection, user_id=user_id, patient_id=patient_id, report_id=body.report_id)
    seen, items = set(), []
    for chunk in chunks:
        for item in parse_lab_values(chunk["text"], chunk["page"]):
            key = (item["page"], item["name"].lower(), item["value"], item["unit"])
            if key not in seen:
                seen.add(key)
                items.append(item)
    if body.use_llm and chunks:
        try:
            provider = get_provider()
        except LLMError:
            provider = None
        if provider:
            for chunk in chunks:
                for item in extract_with_llm(provider, chunk["text"], chunk["page"]):
                    key = (item["page"], item["type"], item["name"].lower())
                    if key not in seen:
                        seen.add(key)
                        items.append(item)
    return {"reportId": body.report_id, "candidates": items}


@router.post("/memory/extract-message")
def extract_message_memories(
    body: MessageMemoryRequest,
    owner: tuple = Depends(owner_from_headers),
    provider=Depends(get_provider_dep),
):
    """Facts the patient states about themselves. Always returned as candidates for the user to confirm."""
    return {"candidates": extract_with_llm(provider, body.text)}
