# AEGIS AI — Hackathon Demonstration Guide & Script

> **SAFETY GUARANTEE:** Every demo scenario runs strictly in **MOCK / TEST mode**. Backend startup explicitly blocks live Razorpay keys (`rzp_live_*`), and no real payment or external email can be executed during the presentation.

## 1. Demo Accounts (Real Backend JWT Login)
Password for all seeded demo accounts: **`AegisDemo!2026`**

| Role | Name | Email | What It Demonstrates |
| --- | --- | --- | --- |
| **ADMIN** | Siddharth Rao | `admin@aegis-demo.local` | Full control, policy overrides, recovery, compensation |
| **APPROVER** | Ananya Verma | `approver@aegis-demo.local` | Signs off sensitive refunds & emails (enforces Separation of Duties) |
| **OPERATOR** | Rohan Mehta | `operator@aegis-demo.local` | Creates/plans workflows; blocked from self-approving or reading global audit logs |
| **AUDITOR** | Priya Iyer | `auditor@aegis-demo.local` | Read-only live Socket.IO audit stream & SHA-256 chain verification |

## 2. One-Time Setup & Seed Commands
```powershell
npm run db:seed --workspace=@aegis/db
npm run db:seed:demo --workspace=@aegis/db
npm run dev:api   # Terminal 1
npm run dev:web   # Terminal 2
```
Open **`http://localhost:3000/demo`** for the **Hackathon Presentation Deck**.

## 3. Scenarios & Expected Results
- **Scenario 1 (`tr_demo_s1_refund`):** Safe Customer Refund (₹2,000 · Order #1024) — `WAITING_FOR_APPROVAL` → blocked for `OPERATOR` → approved by `APPROVER` → mock refund executed once (`providerMode: "MOCK"`), full audit trail logged.
- **Scenario 2 (`tr_demo_s2_recovery`):** Workflow Failure & Recovery — `step_1` (`getOrderDetails`) `COMPLETED` + checkpointed, `step_2` (`updateOrderStatus`) `FAILED` (simulated `503`) → Recover skips `step_1` and safely resumes.
- **Scenario 3 (`tr_demo_s3_undo`):** Undo & Compensation — `step_1` (`updateCustomerDetails`) captured `previousState: { address: "42 MG Road, Bengaluru 560001" }` → click **Undo / Compensate** → restores original address and records both actions in SHA-256 audit chain.

## 4. 3-Minute Live Presenter Script
- **0:00–0:25:** Problem statement — autonomous AI agents need deterministic governance before touching payments or customer data.
- **0:25–0:45:** Show `/demo` Safe Mode lock (`rzp_live_*` hard-blocked, live Neon PostgreSQL + Socket.IO).
- **0:45–1:35:** Scenario 1 — Switch `OPERATOR` → show paused refund gate → switch `APPROVER` → approve → verify live audit entry.
- **1:35–2:15:** Scenario 2 — Open failed multi-step workflow → inspect checkpoint → click **Recover** → prove `step_1` is never repeated.
- **2:15–2:45:** Scenario 3 — Open address update → click **Undo / Compensate** → show restored value + hash-chained trail.
- **2:45–3:00:** Switch `AUDITOR` → open `/history` → **Verify SHA-256 Chain** → mention 20/20 passing Vitest + Supertest tests.
