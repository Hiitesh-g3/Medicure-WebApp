# Architecture

## Services

| Service | Tech | Exposure |
|---|---|---|
| frontend | React/Vite, served by nginx in prod | public; nginx proxies `/api` and `/auth` to backend |
| backend | Express | public via nginx |
| worker | same image as backend, `node src/worker.js` | internal |
| ml | FastAPI | internal only; requires `X-Internal-Token` (503 if the token is not configured) |
| chromadb | Chroma server | internal |
| redis | Redis 7 | internal |
| mongo | MongoDB | internal (dev: container; prod: external) |
| streamlit-admin | Streamlit, compose profile `admin` | `127.0.0.1` only, password gate |

## Medicine scan flow

1. `POST /api/medicure/analyze` validates the image (magic bytes, 5 MB), stores it privately, creates a `Job` and enqueues it. Response: `202 {jobId}`.
2. The worker calls the ML service (OCR, then LLM), saves the result against the owner and patient profile, and sets the job to COMPLETED.
3. The client polls `GET /api/jobs/:id` (QUEUED, PROCESSING, RETRYING, COMPLETED, FAILED).

Reliability: 3 attempts with exponential backoff, non-transient errors fail immediately, a job timeout, bounded retention, and a dedupe key (sha256 of user + file hash + type) so retries and double-submits do not create duplicate work.

## Report RAG flow

Upload (`POST /api/reports`, PDF or image, 20 MB, encrypted at rest) → queue `report-ingest` → ML `/reports/ingest`: PyMuPDF text with OCR fallback → cleaning → page-bounded token chunks (220/40 overlap) → local embeddings → ChromaDB with `user_id`/`patient_id` metadata.

Question (`POST /api/chat/conversations/:id/messages`) → retrieve with a mandatory owner filter and a minimum similarity score → prompt: safety rules, memories, report excerpts tagged `[R1]…`, conversation summary, recent window, question. With no excerpts and no memories a fixed "not found in your uploaded reports" reply is returned without calling the LLM.

A test enforces that the vector store is only queried from `ml/rag/retrieval.py`.

## Memory

- **Short-term**: last `CHAT_WINDOW_MESSAGES` messages plus a rolling summary, per conversation.
- **Long-term** (needs consent, recorded append-only): typed memories (`lab_value`, `allergy`, `condition`, `medication`, `event`, `concern`). Lab values come from a deterministic parser with an evidence line. LLM-proposed items need a verbatim evidence quote and stay `candidate` until the user confirms. Only confirmed memories are used in answers.
- Corrections create a new record that supersedes the old one; deletion scrubs content (keeping an id tombstone) and cascades along the correction chain. Deleting a report scrubs memories derived from it. Optional retention sweeps via `MEMORY_RETENTION_DAYS` / `CONVERSATION_RETENTION_DAYS`.

## Data ownership

All user data has `ownerUserId` and `patientId`. Access goes through `lib/ownership.js` (`findOwned`, `listOwned`, `createOwned`, `deleteOwned`); a record owned by someone else is indistinguishable from a missing one (404). The `X-Patient-Id` header selects a patient profile and is validated against the caller. Sensitive reads, exports and deletes are written to `AuditLog`.
