from typing import List, Optional

from ai.llm_provider import LLMProvider

from .prompt import NOT_FOUND_MESSAGE, SAFETY_SYSTEM, build_prompt
from .retrieval import retrieve

SNIPPET_CHARS = 240


def answer_question(
    *,
    collection,
    embedder,
    provider: LLMProvider,
    user_id: str,
    patient_id: str,
    question: str,
    memories: Optional[List[dict]] = None,
    history: Optional[List[dict]] = None,
    summary: str = "",
    report_ids: Optional[List[str]] = None,
    k: int = 5,
    min_score: Optional[float] = None,
) -> dict:
    # Retrieval always runs through the owner-filtered function.
    chunks = retrieve(
        collection,
        embedder,
        question,
        user_id=user_id,
        patient_id=patient_id,
        k=k,
        report_ids=report_ids,
        min_score=min_score,
    )

    if not chunks and not memories:
        # Nothing supports an answer: do not call the model, do not guess.
        return {
            "answer": NOT_FOUND_MESSAGE,
            "grounded": False,
            "citations": [],
            "provider": provider.name,
            "model": provider.model,
        }

    prompt = build_prompt(question, chunks, memories, history, summary)
    answer = provider.generate(SAFETY_SYSTEM, prompt, temperature=0.2)
    citations = [
        {
            "tag": f"R{i}",
            "reportId": c.report_id,
            "reportName": c.report_name,
            "page": c.page,
            "chunkIndex": c.chunk_index,
            "score": c.score,
            "snippet": c.text[:SNIPPET_CHARS],
        }
        for i, c in enumerate(chunks, start=1)
    ]
    return {
        "answer": answer.strip(),
        "grounded": True,
        "citations": citations,
        "provider": provider.name,
        "model": provider.model,
    }


def summarize_conversation(provider: LLMProvider, previous: str, messages: List[dict]) -> str:
    convo = "\n".join(f"{m['role'].upper()}: {m['content']}" for m in messages)
    prompt = (
        (f"EXISTING SUMMARY:\n{previous}\n\n" if previous else "")
        + f"NEW MESSAGES:\n{convo}\n\n"
        "Write an updated summary in under 150 words. Keep only what the user asked about, "
        "which reports and values were discussed, and open questions. Do not add medical advice."
    )
    return provider.generate(
        "You condense chat history faithfully. Never add information that is not in the messages.",
        prompt,
        temperature=0.0,
    ).strip()
