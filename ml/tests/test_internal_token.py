import os
import sys
import types

import pytest
from fastapi.testclient import TestClient

ROOT = os.path.dirname(os.path.dirname(__file__))
sys.path.insert(0, ROOT)

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32


class FakePipeline:
    def process_image_bytes(self, data):
        return {"ai_parsed": {"medicines": [{"brand_name": "Calpol"}]}}


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("MEDICURE_DB_PATH", str(tmp_path / "medicure_memory.db"))  # isolated SQLite file
    stub = types.ModuleType("pipeline")
    stub.get_pipeline = lambda: FakePipeline()
    monkeypatch.setitem(sys.modules, "pipeline", stub)
    for name in ("ml_api", "database"):
        sys.modules.pop(name, None)
    monkeypatch.setenv("ML_INTERNAL_TOKEN", "secret-token")
    import ml_api

    return TestClient(ml_api.app)


def post(client, headers=None, data=PNG, name="a.png"):
    return client.post("/analyze-image", files={"file": (name, data, "image/png")}, headers=headers or {})


def test_missing_token_is_rejected(client):
    assert post(client).status_code == 401


def test_wrong_token_is_rejected(client):
    assert post(client, {"X-Internal-Token": "nope"}).status_code == 401


def test_unconfigured_service_fails_closed(client, monkeypatch):
    monkeypatch.delenv("ML_INTERNAL_TOKEN")
    assert post(client, {"X-Internal-Token": "anything"}).status_code == 503


def test_valid_token_stores_owner_with_scan(client):
    res = post(client, {"X-Internal-Token": "secret-token", "X-User-Id": "u1", "X-Patient-Id": "p1"})
    assert res.status_code == 200
    import sqlite3

    row = sqlite3.connect("medicure_memory.db").execute(
        "SELECT user_id, patient_id FROM scans WHERE scan_id=?", (res.json()["scan_id"],)
    ).fetchone()
    assert row == ("u1", "p1")


def test_non_image_bytes_are_rejected_even_with_png_name(client):
    res = post(client, {"X-Internal-Token": "secret-token"}, data=b"MZ-not-an-image-at-all")
    assert res.status_code == 400


def test_no_cors_by_default(client):
    res = client.options(
        "/analyze-image",
        headers={"Origin": "http://evil.example", "Access-Control-Request-Method": "POST"},
    )
    assert "access-control-allow-origin" not in res.headers
