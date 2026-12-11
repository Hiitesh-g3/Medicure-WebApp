import pathlib

import pytest

from rag import store
from rag.chunk import Chunk
from rag.retrieval import retrieve

TEXT = "Hemoglobin 13.5 g/dL reference range 12.0 to 16.0 g/dL"


def add(collection, embedder, user, patient, report, text=TEXT, page=1):
    chunks = [Chunk(text=text, page=page, index=0)]
    store.add_chunks(
        collection,
        user_id=user,
        patient_id=patient,
        report_id=report,
        report_name=f"{report}.pdf",
        report_date="2026-01-10",
        chunks=chunks,
        embeddings=embedder.embed([text]),
    )


def test_other_users_chunks_are_never_returned(collection, embedder):
    add(collection, embedder, "userA", "patA", "reportA")
    add(collection, embedder, "userB", "patB", "reportB")
    got = retrieve(collection, embedder, "hemoglobin value", user_id="userA", patient_id="patA", k=10)
    assert [c.report_id for c in got] == ["reportA"]
    got = retrieve(collection, embedder, "hemoglobin value", user_id="userB", patient_id="patB", k=10)
    assert [c.report_id for c in got] == ["reportB"]


def test_same_user_other_patient_is_isolated(collection, embedder):
    add(collection, embedder, "userA", "self", "r1")
    add(collection, embedder, "userA", "mother", "r2")
    got = retrieve(collection, embedder, "hemoglobin", user_id="userA", patient_id="self", k=10)
    assert [c.report_id for c in got] == ["r1"]


def test_user_with_no_reports_gets_nothing(collection, embedder):
    add(collection, embedder, "userA", "patA", "reportA")
    assert retrieve(collection, embedder, "hemoglobin", user_id="userC", patient_id="patC") == []


def test_matching_user_with_wrong_patient_gets_nothing(collection, embedder):
    add(collection, embedder, "userA", "patA", "reportA")
    assert retrieve(collection, embedder, "hemoglobin", user_id="userA", patient_id="patB") == []


@pytest.mark.parametrize("user,patient", [("", "p"), ("u", ""), (None, "p"), ("u", None)])
def test_retrieval_cannot_run_without_an_owner(collection, embedder, user, patient):
    with pytest.raises(ValueError):
        retrieve(collection, embedder, "hemoglobin", user_id=user, patient_id=patient)


def test_owner_arguments_are_keyword_only(collection, embedder):
    with pytest.raises(TypeError):
        retrieve(collection, embedder, "hemoglobin", "userA", "patA")


def test_report_filter_narrows_but_never_widens(collection, embedder):
    add(collection, embedder, "userA", "patA", "r1")
    add(collection, embedder, "userA", "patA", "r2")
    add(collection, embedder, "userB", "patB", "rB")
    got = retrieve(collection, embedder, "hemoglobin", user_id="userA", patient_id="patA", report_ids=["r1", "rB"])
    assert [c.report_id for c in got] == ["r1"]


def test_delete_report_only_touches_owner(collection, embedder):
    add(collection, embedder, "userA", "patA", "shared-id")
    add(collection, embedder, "userB", "patB", "shared-id")
    store.delete_report(collection, user_id="userA", patient_id="patA", report_id="shared-id")
    assert retrieve(collection, embedder, "hemoglobin", user_id="userA", patient_id="patA") == []
    assert len(retrieve(collection, embedder, "hemoglobin", user_id="userB", patient_id="patB")) == 1


def test_vector_store_is_only_queried_through_retrieve():
    """Guards against a second, unfiltered query path being added."""
    root = pathlib.Path(__file__).resolve().parent.parent
    offenders = []
    for path in root.rglob("*.py"):
        parts = path.relative_to(root).parts
        if parts[0] in ("tests", "venv", ".venv") or path.name == "retrieval.py":
            continue
        if ".query(" in path.read_text(encoding="utf-8", errors="ignore") and "collection" in path.read_text():
            offenders.append(str(path))
    assert offenders == []
