# Security notes

- **Auth**: bcrypt passwords, optional Google OAuth. Access JWT (`sub` = user id, `sid` = session id) in an httpOnly cookie; refresh token is random, stored hashed server-side, rotated on use, revoked on logout. Cookies: `COOKIE_SECURE`, `COOKIE_SAMESITE`.
- **Isolation**: ownership checks on every query (see `architecture.md`); the ML service trusts owner headers only from the Express backend, authenticated with `X-Internal-Token`. CORS on the ML service is off unless `CORS_ORIGINS` is set.
- **Files**: random names, stored outside any static route, type verified by magic bytes, size limits (5 MB images, 20 MB PDFs), reports encrypted with AES-256-GCM (`FILE_ENCRYPTION_KEY`).
- **Rate limiting**: Redis-backed, per group: auth (per IP), medicine upload, report upload, chat, general (per user). 429 responses carry `Retry-After` and `RateLimit-*` headers and JSON `retryAfterSeconds`. Set `TRUST_PROXY=true` behind nginx.
- **Headers/validation**: helmet, zod validation of request bodies, escaped regex in drug search.
- **Privacy**: long-term memory is opt-in; consent changes are logged; users can export-free view, correct and delete memories, reports and conversations.
- **Secrets**: nothing secret is read from source. Use the `.env.example` files. Keys that were ever committed in earlier history must be rotated; history was intentionally not rewritten.
- **LLM calls**: with `LLM_PROVIDER=gemini`, prompts containing report excerpts are sent to Google's API. Use `medgemma` with local weights if that is not acceptable.
- **Admin**: queue metrics, failed-job view and retry require an admin user; the Streamlit dashboard has a password gate and should stay on a private network.
