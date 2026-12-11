# API (Express, all JSON, cookie auth unless noted)

Send `X-Patient-Id` to act on a non-default patient profile.

| Area | Endpoints |
|---|---|
| Auth | `POST /api/auth/register`, `login`, `refresh`, `logout`; `GET /api/auth/me`; Google OAuth under `/auth/google` |
| Patients | `GET/POST /api/patients`, `GET/PATCH/DELETE /api/patients/:id` |
| Medicine scan | `POST /api/medicure/analyze` (multipart `image`, returns `202 {jobId}`); `GET /api/jobs`, `GET /api/jobs/:id` |
| Medicine catalog | `POST /api/pill/upload`, `/confirm`, `/manual`; `GET /api/pill/status/:id`, `/:id/file`; `DELETE /api/pill/delete/:id` |
| History | `POST /api/prediction/save`; `GET /api/prediction/history`, `/history/:id`; `DELETE /api/prediction/history/:id` |
| Reports | `POST /api/reports` (multipart `file`); `GET /api/reports`, `/:id`, `/:id/file`; `POST /api/reports/:id/retry`; `DELETE /api/reports/:id` |
| Chat | `GET /api/chat/provider`; `POST/GET /api/chat/conversations`; `GET/DELETE /api/chat/conversations/:id`; `POST /api/chat/conversations/:id/messages` |
| Memory | `GET/PUT /api/memory/consent`; `GET/POST/DELETE /api/memory`; `POST /api/memory/:id/confirm`; `PATCH/DELETE /api/memory/:id`; `GET /api/memory/labs/:name/timeline` |
| Admin | `GET /api/admin/queues`, `/api/admin/jobs/failed`; `POST /api/admin/jobs/:id/retry`; `GET /api/pill/export` |
| Ops | `GET /health` |

Errors: `{ "error": "..." }` with 400 (validation), 401, 404 (missing or not yours), 413, 429 (`Retry-After`).
