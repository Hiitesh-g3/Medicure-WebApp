# MediCure

MediCure helps people understand medicines and their own medical reports.

- **Medicine ID** – photograph a medicine strip (or type a name). OCR and an LLM turn it into plain-language information.
- **Ask my Reports** – upload lab reports (PDF/image) and ask questions. Answers come only from *your* uploaded reports and are cited.
- **Health Memory** – with explicit consent, the app remembers confirmed facts (lab values, allergies, conditions, medications) so later answers can use them. You can review, correct and delete everything.

> **Disclaimer.** MediCure is an information tool, not a medical device. It does not diagnose or prescribe.
> Always confirm with a doctor or pharmacist. Answers can be wrong.

## Architecture

```
Browser ── nginx (frontend) ──► Express API ──► MongoDB
                                   │  │
                                   │  └─► Redis ◄── BullMQ worker ──► ML service (FastAPI)
                                   │                                   ├─ Tesseract / PyMuPDF
                                   └──── X-Internal-Token ───────────► ├─ ChromaDB (vectors, per-user filter)
                                                                       └─ LLM provider (Gemini | Med-Gemma)
```

| Folder | What it is |
|---|---|
| `frontend/` | React + Vite + Tailwind SPA |
| `backend/` | Node/Express API, auth, ownership checks, BullMQ queues and worker |
| `ml/` | FastAPI service: OCR, RAG, memory extraction, LLM provider; Streamlit admin dashboard |
| `docs/` | Architecture, API, security notes, baseline |

Key properties (see `docs/` for detail):

- **Accounts and isolation** – every record carries an owner; cross-user access returns 404. Sessions use short-lived access tokens plus rotating server-side refresh tokens.
- **Async OCR** – uploads return `202 {jobId}` immediately. A separate worker runs OCR/analysis through Redis + BullMQ with retries, idempotency and failure reporting.
- **RAG** – reports are extracted, chunked, embedded locally and stored in ChromaDB. Every retrieval is filtered by user and patient; if nothing relevant is found the app says so instead of guessing.
- **Memory** – short-term conversation window with a rolling summary; long-term memory is opt-in, evidence-backed, correctable and deletable.
- **Protection** – Redis-backed per-endpoint rate limits (429 + `Retry-After`), helmet, input validation, file-type sniffing and size limits, encrypted report storage.
- **LLM provider** – `LLM_PROVIDER=gemini` is the default (needs `GEMINI_API_KEY`). `medgemma` loads your own local fine-tuned weights (`MEDGEMMA_MODEL_PATH`, needs a GPU-capable setup and `ml/requirements-medgemma.txt`). The UI shows which provider is actually active.

## Run with Docker (recommended, Windows-friendly)

Requirements: Docker Desktop, Node 20+ (only for the helper scripts).

```powershell
copy backend\.env.example backend\.env
copy ml\.env.example ml\.env
copy .env.example .env
```

Edit `backend\.env` and `ml\.env`:

- `JWT_SECRET`, `ML_INTERNAL_TOKEN` (same value in both files), `FILE_ENCRYPTION_KEY` – long random values.
- `GEMINI_API_KEY` in `ml\.env`.
- Inside Docker use `MONGO_URI=mongodb://mongo:27017/medicure` and `REDIS_URL=redis://redis:6379`.

```powershell
npm run up:dev     # mongo + redis + chroma + ml + backend + worker + Vite on http://localhost:5173
npm run up:prod    # nginx on http://localhost (set MONGO_URI to your own MongoDB)
npm run down:dev
```

The first start downloads the embedding model (`BAAI/bge-small-en-v1.5`) into a volume. The ML service is not published to the host in prod and is only reachable from the backend with the internal token. The Streamlit admin dashboard is opt-in (`--profile admin`, bound to `127.0.0.1:8502`) and password-protected via `ADMIN_DASHBOARD_PASSWORD`; keep it off the public internet.

## Run without Docker

You need MongoDB, Redis, Tesseract OCR (Windows installer: UB-Mannheim build) and Python 3.12.

```powershell
# ML service
cd ml
python -m venv .venv ; .\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn ml_api:app --port 9000

# API and worker (two terminals)
cd backend ; npm install
npm run dev
npm run dev:worker

# Frontend
cd frontend ; npm install ; npm run dev
```

Upgrading from the previous version? Run `npm run migrate:users -- --dry-run` in `backend/` first; the script is non-destructive and idempotent.

## Tests

```powershell
cd backend ; npm test                   # Jest + supertest (needs mongod; uses a throwaway Redis db)
cd ml ; pip install -r requirements-dev.txt ; pytest
cd frontend ; npm run lint ; npm run build
```

Backend tests spawn a Redis server and use `mongodb-memory-server`; set `MONGOMS_SYSTEM_BINARY` to a local `mongod` if the binary cannot be downloaded. Tests use only synthetic data.

## Configuration

Every variable is documented in `backend/.env.example`, `ml/.env.example`, `frontend/.env.example` and the root `.env.example`. Never commit real `.env` files.

## Limits and known gaps

- The embedding model download, Tesseract inside the ML image and the Med-Gemma provider were not exercised in the build environment; verify them on first run.
- Retrieval quality depends on report text quality; scanned reports rely on OCR.
- Anyone who had access to the earlier repository history should treat keys committed there as compromised and rotate them.
