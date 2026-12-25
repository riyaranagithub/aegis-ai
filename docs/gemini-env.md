# AEGIS AI — Google Gemini Environment Variables

This project uses the official unified Google Gen AI JavaScript SDK (`@google/genai`) inside `packages/ai` (`@aegis/ai`).

## Environment Variables

| Variable                | Required              | Default            | Description                                                                                                                       |
| ----------------------- | --------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `AI_MODE`               | No                    | `mock`             | Planner mode in `apps/api`: `mock` (offline deterministic planner) or `gemini` (live Gemini API calls).                           |
| `GEMINI_API_KEY`        | When `AI_MODE=gemini` | _(empty)_          | Server-side API key from Google AI Studio. **Never** prefix with `NEXT_PUBLIC_`, never commit, and never log.                     |
| `GEMINI_MODEL`          | No                    | `gemini-2.5-flash` | Gemini model ID used by `GeminiService`.                                                                                          |
| `GEMINI_TIMEOUT_MS`     | No                    | `20000`            | Per-request timeout in milliseconds (enforced via `AbortController` and SDK `httpOptions.timeout`). Valid range: `1000`–`120000`. |
| `GEMINI_MAX_RETRIES`    | No                    | `2`                | Maximum automatic retries with exponential backoff + jitter on transient `429` / `503` responses. Valid range: `0`–`5`.           |
| `GEMINI_RATE_LIMIT_RPM` | No                    | `15`               | Local sliding-window rate limit (requests per minute) protecting upstream API quota. Valid range: `1`–`300`.                      |

## Security Rules

- `GEMINI_API_KEY` is accessed strictly server-side through `getGeminiApiKey()` in `apps/api/src/config/env.ts` and passed to `GeminiService`.
- Error messages are scrubbed via `sanitizeErrorMessage()` to strip `AIza...` keys or exact secret values before logging or returning responses.
- Every user prompt is stripped of control characters and wrapped in escaped `<user_request>` tags to reduce prompt-injection risk.
- Every model response must pass JSON parsing, allowlist checks, dependency checks, and **Zod schema validation** before reaching the workflow engine.
- The LLM **never** executes tools directly. The deterministic `risk-engine` and `approval-engine` always enforce static risk floors and human approval gates.

## Local Setup (PowerShell)

```powershell
Copy-Item apps/api/.env.example apps/api/.env
# Edit apps/api/.env:
#   AI_MODE=gemini
#   GEMINI_API_KEY=your-real-key
npm run dev:api
```
