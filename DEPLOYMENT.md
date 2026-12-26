# AEGIS AI — Deployment & Operations Guide

## Architecture Overview

```text
Vercel (Next.js)              Render (Node.js Web)              Neon (Managed PostgreSQL)
 apps/web          HTTPS/WSS   apps/api (Express + Socket.IO)    users, workflows, steps,
 (NO SECRETS!)  ────────────►  auth, RBAC, policies, approvals ─► approvals, checkpoints,
                               audit chain, payments, email       audit_logs, idempotency_records
                                          │
                                          │ Redis (Upstash / Render Redis, TLS rediss://)
                                          ▼
                               Render (Background Worker)
                                apps/worker (BullMQ)
                                retries, backoff, DLQ, recovery sweeps
```

> **Security Rule:** **Never** expose `DATABASE_URL`, `REDIS_URL`, `GEMINI_API_KEY`, `RAZORPAY_KEY_SECRET`, `RESEND_API_KEY`, `JWT_ACCESS_SECRET`, or `SERVICE_API_KEY` to Vercel / `apps/web`. Only `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_WS_URL` belong on the frontend.

---

## 1. Managed PostgreSQL (Neon)

Your Neon database (`aegis_ai`) already holds all 4 Prisma migrations and the 3 demo scenarios.

To apply migrations to any fresh PostgreSQL database:
```bash
# Use the DIRECT (non-pooled) connection string for migrations!
DATABASE_URL="postgresql://<user>:<pass>@<direct-host>/aegis_ai?sslmode=require" \
  npm run db:deploy --workspace=@aegis/db

# Seed core roles (ADMIN, APPROVER, OPERATOR, AUDITOR) & connected tools
npm run db:seed --workspace=@aegis/db

# Optional: Seed the 3 safe demo scenarios (blocked if RAZORPAY_KEY_ID starts with rzp_live_)
npm run db:seed:demo --workspace=@aegis/db
```

---

## 2. Managed Redis (Upstash or Render Redis)

1. Provision a Redis instance (Upstash serverless Redis or Render Key Value).
2. Copy the TLS URL (`rediss://default:<token>@<host>:6379`).
3. Set `REDIS_URL` on **both** `aegis-api` and `aegis-worker` in Render.

---

## 3. Backend API & Persistent Worker (Render)

A ready-to-use Blueprint is provided at [`render.yaml`](./render.yaml).

1. Push your latest commit to GitHub (`riyaranagithub/aegis-ai`).
2. In Render Dashboard → **New** → **Blueprint** → select `riyaranagithub/aegis-ai`.
3. Render creates two services:
   - **`aegis-api`** (Web Service): builds packages, runs `prisma migrate deploy`, starts Express + Socket.IO, probes `/health/live`.
   - **`aegis-worker`** (Background Worker): starts persistent BullMQ worker with concurrency `4`, max attempts `3`, exponential backoff, DLQ retention, and periodic recovery sweep every `60s`.
4. Fill in the prompted `sync: false` secrets:
   - `DATABASE_URL` (Neon direct/pooled URL)
   - `REDIS_URL` (Upstash/Render `rediss://...`)
   - `CORS_ORIGIN` (your exact Vercel URL, e.g. `https://aegis-ai.vercel.app`, no trailing slash; comma-separate multiple origins)
   - Optional provider keys (`GEMINI_API_KEY`, `RAZORPAY_KEY_ID=rzp_test_*`, `RAZORPAY_KEY_SECRET`, `RESEND_API_KEY`)
5. **Do not** set `rzp_live_*` — backend startup intentionally aborts if live Razorpay credentials are detected.

### Health Checks & Worker Monitoring
- **Liveness:** `GET https://<api-host>/health/live` → `200 { status: "ok", uptimeSeconds, ... }`
- **Readiness:** `GET https://<api-host>/health/ready` → `200` when PostgreSQL responds to `SELECT 1` (`503` if degraded), plus safe non-secret statuses for AI, Redis, Razorpay mode, Resend mode, and `connectedSocketClients`.
- **Reliability Status (Auth: `ADMIN`/`APPROVER`/`AUDITOR`):** `GET /api/v1/reliability/status` → `sourceOfTruth: "postgresql"`, `redisConfigured`, and grouped `idempotency_records` counts.
- **Worker Logs:** Monitor Render → `aegis-worker` → **Logs** for:
  - `[aegis-worker] Started (...) concurrency=4 timeoutMs=30000 maxAttempts=3`
  - `[aegis-worker] Recovery sweep detected N interrupted workflow(s).`
  - Exhausted jobs routed to `aegis-dlq` + audited as `worker.job_moved_to_dlq`.

---

## 4. Frontend (Vercel)

Config is provided at [`apps/web/vercel.json`](./apps/web/vercel.json).

1. In Vercel → **Add New Project** → import `riyaranagithub/aegis-ai`.
2. Set **Root Directory** to `apps/web`.
3. Add **only** these public environment variables:
   ```env
   NEXT_PUBLIC_API_URL=https://<your-aegis-api>.onrender.com
   NEXT_PUBLIC_WS_URL=https://<your-aegis-api>.onrender.com
   ```
4. Deploy! Vercel automatically sends `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy`.
5. Copy the resulting Vercel URL into Render's `CORS_ORIGIN` environment variable on `aegis-api` and trigger a redeploy if changed (required for both REST CORS and Socket.IO WebSocket handshakes).

---

## 5. Post-Deployment End-to-End Verification Checklist

Run this sequence against your **live deployed Vercel + Render URLs**:

1. **Health Probes:** Open `https://<api-host>/health/live` and `/health/ready` → confirm `status: "ok"` and `database.status: "connected"`.
2. **CORS & WebSocket:** Open `https://<vercel-host>/demo` → confirm zero CORS errors in DevTools and `LIVE` Socket.IO badge after login.
3. **Login & RBAC:** Click **Switch to OPERATOR** (`operator@aegis-demo.local` / `AegisDemo!2026`) → verify `/dashboard` loads KPIs matching Risk Distribution total.
4. **AI Plan & Workflow Creation:** On `/chat`, run `"Refund ₹2,000 for order #1024 and send a confirmation email."` → verify 10-step plan renders with `Approval Gate` badges.
5. **Approval Gate & SoD:** Confirm `OPERATOR` cannot approve Scenario 1 (`WAITING_FOR_APPROVAL`); switch to `APPROVER` → approve in `/approvals` → verify mock refund executes once and audit log updates live via Socket.IO.
6. **Recovery:** Open Scenario 2 (`FAILED`, checkpointed `step_1`) → click **Recover** → confirm `step_1` is skipped and workflow recovers cleanly.
7. **Undo & Compensation:** Open Scenario 3 → click **Undo / Compensate** → confirm original address restored and logged.
8. **Audit Integrity:** Switch to `AUDITOR` → open `/history` → click **Verify SHA-256 Chain** → confirm green **`Verified`** badge (`valid: true`).

---

## 6. Maintenance & Operations Runbook

- **Secret Rotation:** Rotate `JWT_ACCESS_SECRET` (invalidates existing tokens cleanly), `SERVICE_API_KEY`, `GEMINI_API_KEY`, `RAZORPAY_KEY_SECRET`, or `RESEND_API_KEY` directly in Render → restart `aegis-api` / `aegis-worker`.
- **Database Migrations:** Always run additive migrations via `npm run db:deploy --workspace=@aegis/db` against the direct Neon URL. Back up Neon via a point-in-time branch before schema changes.
- **Rollbacks:**
  - *Frontend:* Vercel → Deployments → **Promote to Production** on the previous green build.
  - *Backend / Worker:* Render → Service → **Rollback** to previous deploy.
- **Structured Logging:** `aegis-api` outputs JSON logs (with `requestId`, `method`, `path`, `statusCode`, `durationMs`, `userId`, `role`, and secret redaction) suitable for Render Log Streams, Datadog, or Grafana Loki.
- **Demo Reset (non-production only):** Run `npm run db:reset:demo --workspace=@aegis/db` locally to restore Scenarios 1–3 and verify the SHA-256 chain (script refuses to run when `NODE_ENV=production`).
- **Production Hardening Follow-Ups:** See [`security-review.md`](file:///C:/Users/HP/.gemini/antigravity/brain/c3dbb77d-b039-4557-bdb1-0d7dbf311b57/security-review.md) — migrate `AuthService` to PostgreSQL `users`, unify `/approvals` onto Prisma `Approval`, move browser JWTs to `HttpOnly` cookies, add DB-level trigger on `audit_logs`, and back rate limiters with Redis.
