import sys
import types

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from conftest import LAB_LINES, make_text_pdf
import rag_api
from ai.llm_provider import LLMProvider

TOKEN = {"X-Internal-Token": "secret-token"}


class FakeProvider(LLMProvider):
    name = "fake"
    model = "fake-1"

    def __init__(self):
        self.calls = []

    def generate(self, system, prompt, temperature=0.2):
        self.calls.append((system, prompt))
        return "Your hemoglobin is 13.5 g/dL [R1]."


@pytest.fixture()
def ctx(collection, embedder, monkeypatch):
    monkeypatch.setenv("ML_INTERNAL_TOKEN", "secret-token")
    provider = FakeProvider()
    app = FastAPI()
    app.include_router(rag_api.router)
    app.dependency_overrides[rag_api.get_collection] = lambda: collection
    app.dependency_overrides[rag_api.get_embedder_dep] = lambda: embedder
    app.dependency_overrides[rag_api.get_provider_dep] = lambda: provider
    return TestClient(app), provider


def owner(user, patient):
    return {**TOKEN, "X-User-Id": user, "X-Patient-Id": patient}


def ingest(client, user, patient, report_id="rep1"):
    pdf = make_text_pdf([LAB_LINES])
    return client.post(
        "/reports/ingest",
        files={"file": ("blood.pdf", pdf, "application/pdf")},
        data={"report_id": report_id, "report_name": "blood.pdf", "report_date": "2026-01-10"},
        headers=owner(user, patient),
    )


def ask(client, user, patient, question="what is my hemoglobin", **extra):
    return client.post("/chat/answer", json={"question": question, **extra}, headers=owner(user, patient))


def test_endpoints_require_internal_token(ctx):
    client, _ = ctx
    assert client.post("/chat/answer", json={"question": "x"}).status_code == 401
    assert client.post("/chat/answer", json={"question": "x"}, headers={"X-Internal-Token": "bad"}).status_code == 401
    assert client.get("/provider").status_code == 401


def test_owner_headers_are_mandatory(ctx):
    client, _ = ctx
    assert client.post("/chat/answer", json={"question": "x"}, headers=TOKEN).status_code == 400


def test_ingest_then_answer_with_citations(ctx):
    client, provider = ctx
    res = ingest(client, "userA", "patA")
    assert res.status_code == 200 and res.json()["chunks"] >= 1
    body = ask(client, "userA", "patA").json()
    assert body["grounded"] is True
    assert body["provider"] == "fake"
    cite = body["citations"][0]
    assert cite["reportName"] == "blood.pdf" and cite["page"] == 1 and cite["reportId"] == "rep1"
    prompt = provider.calls[-1][1]
    assert "Hemoglobin 13.5" in prompt and "QUESTION:" in prompt
    assert "Do not diagnose" in provider.calls[-1][0]


def test_unknown_information_is_stated_and_the_model_is_not_called(ctx):
    client, provider = ctx
    ingest(client, "userA", "patA")
    body = ask(client, "userA", "patA", question="zebra quantum xylophone").json()
    assert body["grounded"] is False and body["citations"] == []
    assert "couldn't find" in body["answer"]
    assert provider.calls == []


def test_another_users_report_is_never_used(ctx):
    client, provider = ctx
    ingest(client, "userA", "patA")
    body = ask(client, "userB", "patB").json()
    assert body["grounded"] is False
    assert provider.calls == []


def test_memories_alone_can_ground_an_answer(ctx):
    client, provider = ctx
    memories = [{"type": "allergy", "name": "Penicillin", "origin": "patient_reported"}]
    body = ask(client, "userB", "patB", question="what am I allergic to", memories=memories).json()
    assert body["grounded"] is True
    assert "Penicillin" in provider.calls[-1][1]


def test_history_and_summary_reach_the_prompt_in_order(ctx):
    client, provider = ctx
    ingest(client, "userA", "patA")
    ask(
        client, "userA", "patA", question="hemoglobin",
        summary="User asked about the blood count.",
        history=[{"role": "user", "content": "explain my report"}, {"role": "assistant", "content": "Sure."}],
        memories=[{"type": "lab_value", "name": "Hemoglobin", "value": "12.1", "unit": "g/dL", "observedAt": "2025-10-01"}],
    )
    prompt = provider.calls[-1][1]
    order = [prompt.index(s) for s in ("MEMORIES", "REPORT EXCERPTS", "SUMMARY OF EARLIER", "RECENT CONVERSATION", "QUESTION:")]
    assert order == sorted(order)


def test_delete_removes_only_the_owners_chunks(ctx):
    client, _ = ctx
    ingest(client, "userA", "patA")
    client.delete("/reports/rep1", headers=owner("userB", "patB"))
    assert ask(client, "userA", "patA").json()["grounded"] is True
    client.delete("/reports/rep1", headers=owner("userA", "patA"))
    assert ask(client, "userA", "patA").json()["grounded"] is False


def test_bad_uploads_are_rejected(ctx):
    client, _ = ctx
    res = client.post(
        "/reports/ingest",
        files={"file": ("x.pdf", b"MZ not a pdf", "application/pdf")},
        data={"report_id": "r"},
        headers=owner("userA", "patA"),
    )
    assert res.status_code == 400


def test_summarize(ctx):
    client, _ = ctx
    res = client.post(
        "/chat/summarize",
        json={"previous": "", "messages": [{"role": "user", "content": "hi"}]},
        headers=owner("userA", "patA"),
    )
    assert res.status_code == 200 and res.json()["summary"]


def test_extract_report_memories_reads_only_the_owners_chunks(ctx):
    client, provider = ctx
    ingest(client, "userA", "patA")
    mine = client.post("/memory/extract-report", json={"report_id": "rep1", "use_llm": False}, headers=owner("userA", "patA"))
    names = {c["name"] for c in mine.json()["candidates"]}
    assert {"Hemoglobin", "WBC Count", "Platelet Count"} <= names
    theirs = client.post("/memory/extract-report", json={"report_id": "rep1", "use_llm": False}, headers=owner("userB", "patB"))
    assert theirs.json()["candidates"] == []


def test_extract_message_candidates(ctx):
    client, provider = ctx
    provider.generate = lambda s, p, temperature=0.2: '[{"type":"allergy","name":"Penicillin","evidence":"allergic to penicillin"}]'
    res = client.post("/memory/extract-message", json={"text": "I am allergic to penicillin"}, headers=owner("userA", "patA"))
    assert res.json()["candidates"][0]["name"] == "Penicillin"
