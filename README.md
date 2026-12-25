# AEGIS AI

**Autonomous Execution & Governance Intelligence System**

AEGIS AI is an Agentic AI platform designed to convert natural-language instructions into validated execution plans, enforce deterministic risk governance, pause for human-in-the-loop (HITL) approvals, execute checkpointed and idempotent operations, and recover or compensate after failures.

> **Current stage:** Initial monorepo scaffold only. No business logic, database migrations, AI planning, or queue execution has been implemented yet.

## Monorepo Structure

```text
aegis-ai/
├── apps/
│   ├── web/              # Next.js App Router frontend (Vercel)
│   ├── api/              # Express.js REST API & control plane (Render)
│   └── worker/           # Background worker shell for BullMQ (Render)
├── packages/
│   ├── shared/           # Shared enums, interfaces, and API constants
│   ├── db/               # Placeholder: PostgreSQL + Prisma schema & audit chain
│   ├── ai/               # Placeholder: Gemini + LangChain.js planner
│   ├── governance/       # Placeholder: deterministic risk engine & policy rules
│   ├── tools/            # Placeholder: ToolRegistry & external adapters
│   └── orchestrator/     # Placeholder: DAG validator, checkpoints & saga engine
├── docs/                 # Architecture & demo documentation
├── docker-compose.yml    # Local PostgreSQL 16 + Redis 7
├── tsconfig.base.json    # Shared strict TypeScript config
└── eslint.config.mjs     # Flat ESLint configuration
```

## Prerequisites

- Node.js `>= 20.0.0`
- npm `>= 10.0.0`
- Docker (optional now; needed when PostgreSQL and Redis are wired in)

## Quick Start

1. **Install dependencies** (from the repository root):

   ```bash
   npm install
   ```

2. **Configure environment variables**:
   - Copy `apps/api/.env.example` → `apps/api/.env`
   - Copy `apps/web/.env.example` → `apps/web/.env.local`
   - Copy `apps/worker/.env.example` → `apps/worker/.env` (when implementing the worker)

3. **Run frontend and backend together**:

   ```bash
   npm run dev
   ```
   - Backend API: `http://localhost:4000/api/v1/health`
   - Frontend UI: `http://localhost:3000` (pings `NEXT_PUBLIC_API_URL`)

4. **Or run services independently**:
   ```bash
   npm run dev:api
   npm run dev:web
   npm run dev:worker
   ```

## Root Scripts

| Script                 | Description                                              |
| ---------------------- | -------------------------------------------------------- |
| `npm run dev`          | Builds `@aegis/shared` and starts API + Web concurrently |
| `npm run dev:api`      | Runs only the Express backend (`apps/api`)               |
| `npm run dev:web`      | Runs only the Next.js frontend (`apps/web`)              |
| `npm run dev:worker`   | Runs only the worker shell (`apps/worker`)               |
| `npm run build`        | Builds all packages and apps                             |
| `npm run typecheck`    | Runs TypeScript checks across all workspaces             |
| `npm run lint`         | Runs ESLint across the monorepo                          |
| `npm run format`       | Formats files with Prettier                              |
| `npm run format:check` | Checks Prettier formatting                               |
| `npm run clean`        | Removes build outputs (`dist`, `.next`)                  |
| `npm run infra:up`     | Starts local PostgreSQL and Redis via Docker Compose     |
| `npm run infra:down`   | Stops local Docker services                              |

## Deployment Targets

- **Frontend (`apps/web`)**: Vercel (`NEXT_PUBLIC_API_URL` set to the Render API URL)
- **Backend (`apps/api`)**: Render Web Service (`CORS_ORIGIN` set to the Vercel domain)
- **Worker (`apps/worker`)**: Render Background Worker (Phase 3+)
