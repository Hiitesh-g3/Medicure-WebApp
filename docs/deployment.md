# Run, push and deploy MediCure (Windows)

## 1. Get the code onto your PC

You received `medicure-v2.bundle` (full git history) and `medicure-v2-source.zip` (files only).

```powershell
git clone medicure-v2.bundle MediCure-v2
cd MediCure-v2
git checkout feat/phase-6-frontend-profiles-429
```

Or unzip `medicure-v2-source.zip` if you only want the files.

## 2. Install

- Docker Desktop (WSL2 backend), Git, Node 20+.

## 3. Configure

```powershell
copy backend\.env.example backend\.env
copy ml\.env.example ml\.env
copy .env.example .env
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Run that last command three times and use the outputs for `JWT_SECRET`, `FILE_ENCRYPTION_KEY` (backend\.env) and `ML_INTERNAL_TOKEN` (same value in backend\.env and ml\.env).

In `ml\.env` set `GEMINI_API_KEY` (a NEW key; the old ones are leaked). In `backend\.env` use:

```
MONGO_URI=mongodb://mongo:27017/medicure
REDIS_URL=redis://redis:6379
ML_SERVICE_URL=http://ml:9000
```

## 4. Run locally

```powershell
npm run up:dev
```

Open http://localhost:5173, register, upload a medicine photo (Medicine ID), upload a report (Report Scanner), then ask questions (Ask my Reports). The first start downloads the embedding model.
Stop with `npm run down:dev`. Tests: `npm run test:backend`.

## 5. Push to GitHub and merge into main

Do not push straight to `main`; merge through a pull request so the ML history is kept.

```powershell
git remote add origin https://github.com/Hiitesh-g3/Medicure-WebApp.git
git push -u origin chore/merge-ml-repo feat/phase-1-auth-isolation feat/phase-2-async-ocr feat/phase-3-rag-chat feat/phase-4-memory feat/phase-5-protection-docker feat/phase-6-docs-cleanup feat/phase-6-frontend-profiles-429
```

On GitHub open a pull request from `feat/phase-6-frontend-profiles-429` into `main` (it contains every earlier phase) and choose **Create a merge commit** (not squash, not rebase). Then:

```powershell
git checkout main
git pull origin main
```

If the repository forbids merge commits, enable them in Settings, General, Pull Requests first.

## 6. Deploy on a server (Ubuntu VM with Docker)

1. Clone the repo, copy the three `.env` files as above.
2. Set `MONGO_URI` to MongoDB Atlas or your own Mongo (prod compose has no Mongo container), `COOKIE_SECURE=true`, `TRUST_PROXY=true`, and in the root `.env` set `PUBLIC_URL=https://your-domain`.
3. `docker compose -f docker-compose.yml -f docker-compose.prod.yml up --build -d`
4. Put HTTPS in front (Caddy or an nginx/Cloudflare tunnel) pointing at port 80 of the stack.
5. Check: `docker compose ps` all healthy, open https://your-domain and register a user.
6. Keep the ML service, Redis, Chroma and Streamlit dashboard unpublished; only the frontend port is public.

## 7. Before going public

- Rotate every key that was ever in the old repo history (Gemini keys, JWT secret, Mongo password).
- Back up the Mongo database and the `uploads_data`, `chroma_data` volumes.
