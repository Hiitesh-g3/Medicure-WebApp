# Baseline: synchronous medicine upload

Purpose: record how `POST /api/medicure/analyze` behaves **before** the asynchronous pipeline (Phase 2),
so the improvement can be measured. In Phase 1 the endpoint still calls the ML service synchronously and
holds the request open until OCR and AI analysis finish.

## Status

**Not yet measured.** The Phase 1 work was done in a sandbox without Tesseract or a Gemini key, so a real
pipeline run was not possible and no numbers are recorded here rather than invent them.
Run the script below on a machine where the ML service works, then fill in the table.

## How to measure

1. Start MongoDB, the ML service (`ml/start_ml.bat`) and the backend (`npm run dev` in `backend/`).
2. Pick a synthetic or public sample image of a medicine strip (never a real patient document).
3. Run, from `backend/`:

```powershell
node scripts/benchmark-upload.js .\sample.jpg --runs 5 --concurrent 5
```

The script registers a throwaway user, sends 5 sequential uploads (median and max latency), then 5 at once
(statuses show timeouts and errors).

## Results (fill in)

| Date | Machine | Image | Sequential median (ms) | Sequential max (ms) | 5 concurrent: max (ms) | 5 concurrent: statuses |
|---|---|---|---|---|---|---|
| | | | | | | |

## Outcome

The synchronous baseline was never measured (no working OCR/Gemini in the build environment), so there is
no before/after comparison to quote. What is verified instead: the backend tests assert that
`POST /api/medicure/analyze` returns `202` with a job id in under 1 s even when the stubbed ML service is
slow, and that concurrent uploads are accepted and completed through the queue.

## Phase 2 target

Upload API returns `202` with a job id in under 1 s regardless of OCR time; five concurrent uploads are all
accepted and complete through the queue with no request timeouts.
