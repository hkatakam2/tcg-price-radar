# Slice 4b: AWS Cloud Deployment & API Key Protection

**GitHub Issue:** [#9](https://github.com/hkatakam2/tcg-price-radar/issues/9)

## Goal
Move the Node.js/TypeScript backend from `localhost` to **AWS** using a containerized, minimal-ops deployment (**ECR + App Runner**) with secrets managed in **AWS Secrets Manager** and simple `X-API-Key` authentication so the extension works from anywhere without exposing your marketplace API quota.

## User-Visible Outcome
You point the Chrome extension's Settings at your HTTPS AWS App Runner URL, paste your API key once, and live price lookups (including SSE streaming from Slice 4) work seamlessly from any machine without running a local backend server.

## Scope

### Extension
- Extend the Settings view (`chrome.storage.sync`) to configure both **Backend Base URL** and **API Key**.
- Send the configured key via the `X-API-Key` header on backend requests from the background service worker.
- Show a clear, actionable error state on `401 Unauthorized` (missing or invalid API key) directing the user to Settings.

### Backend
- Add a multi-stage production `Dockerfile` for `backend/` (TypeScript compile stage + slim Node runtime stage, running as a non-root user).
- Add lightweight `X-API-Key` auth middleware reading `BACKEND_API_KEY` from env (skipped automatically in local dev when unset, required in production when configured).
- Keep `GET /health` unauthenticated so AWS App Runner health checks pass.
- Ensure CORS / headers and SSE flush/keep-alive headers behave cleanly behind HTTPS reverse proxies.

### Infrastructure (AWS)
- Push container images to **Amazon ECR**.
- Deploy the container on **Amazon App Runner** (chosen over API Gateway + Lambda for native SSE streaming support, zero cold-start headache on active sessions, and minimal ops).
- Store all marketplace API credentials (`EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET`, etc.) and `BACKEND_API_KEY` in **AWS Secrets Manager**, injected into App Runner as runtime env vars—never committed to git or bundled into the extension.
- Document a repeatable deploy/update flow (CLI script or GitHub Actions workflow) and App Runner health-check configuration pointing at `/health`.

## Acceptance Criteria
- [ ] `backend/` builds into a runnable Docker image and passes `GET /health` locally.
- [ ] Container is pushed to AWS ECR and running on AWS App Runner over HTTPS.
- [ ] Unauthenticated requests to `/api/*` return `401 Unauthorized` when `BACKEND_API_KEY` is set; `GET /health` remains reachable for health checks.
- [ ] Marketplace credentials live exclusively in AWS Secrets Manager (zero secrets in git or extension bundle).
- [ ] Chrome extension connects to the live App Runner HTTPS URL using the configured `X-API-Key` and renders live/streamed offers end-to-end.

## Edge Cases & Pitfalls
- **SSE buffering:** Reverse proxies or response compression can buffer SSE chunks; disable compression on `/api/prices/stream` and set `Cache-Control: no-cache` + `X-Accel-Buffering: no`.
- **Accidental open endpoint:** Fail startup if `NODE_ENV=production` and `BACKEND_API_KEY` is missing, so a misconfigured deploy never leaves your paid API keys exposed to the internet.
- **Cost & scaling:** Configure modest App Runner CPU/memory and `max-concurrency` / `max-instances` caps so unexpected traffic cannot run up an AWS bill.
- **Local dev parity:** Keep `BACKEND_API_KEY` optional locally so `localhost` testing stays frictionless.

## Dependencies
- **Hard dependency:** [Slice 2](02-backend-api-and-ebay-live-lookup.md) — can be deployed as soon as live eBay lookup works.
- **Recommended timing:** Right after [Slice 4](04-manapool-and-google-shopping-aggregator.md) (Multi-Portal MVP), before Slices 5–6 introduce AWS RDS Postgres and ElastiCache Redis.
