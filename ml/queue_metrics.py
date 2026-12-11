"""Fetches BullMQ queue metrics from the Express backend (internal endpoint, shared-token auth)."""
import json
import os
import urllib.request


def fetch_queue_metrics(timeout: float = 5.0) -> dict:
    base = os.getenv("BACKEND_INTERNAL_URL", "http://localhost:3001").rstrip("/")
    req = urllib.request.Request(
        f"{base}/internal/queue-metrics",
        headers={"X-Internal-Token": os.getenv("ML_INTERNAL_TOKEN", "")},
    )
    with urllib.request.urlopen(req, timeout=timeout) as res:
        return json.loads(res.read().decode("utf-8"))
