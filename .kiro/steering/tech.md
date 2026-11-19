---
inclusion: always
---

# Tech: stack, infrastructure, rules

Source of truth: `.kiro/specs/sanitarium-chaos/` (requirements.md wins over design.md).

## Monorepo (pnpm workspaces)

```
packages/contracts   @sanitarium/contracts: Zod schemas, enums, label map, pure shared functions. No Node-only code.
apps/backend         backend: NestJS on Express, Prisma with driver adapter (planned), tests
apps/frontend        frontend: Next.js App Router static export, MUI, Framer Motion, Zustand, Playwright (planned)
docs/  .env.example  render.yaml  LICENSE (MIT)  README.md
```

Scaffolded toolchain (installed now): pnpm 10.34.9, Node >=22.12 (local dev on Node 24), TypeScript 6.0.x, NestJS 11 (Express, CommonJS), Next.js 16 with React 19, Jest 30 with ts-jest. Prisma, Zod, MUI, Framer Motion, Zustand, fast-check and Playwright are not installed yet. Do not state their versions until a task adds them.

- Backend must not depend on `axios` in P0 (CI checks `pnpm why axios`).
- TypeScript strict everywhere.

## Validator role split

| Concern                                                     | Library                                                                              |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| HTTP DTOs (path, query, body, headers)                      | class-validator with ValidationPipe `{ whitelist, forbidNonWhitelisted, transform }` |
| AI output, env, persisted JSON, shared contracts, responses | Zod, `.strict()`                                                                     |

## Neon and Prisma rules

- Runtime uses the pooled URL (`DATABASE_URL`). Migrations and the Prisma CLI use the direct URL (`DATABASE_URL_UNPOOLED`) via `prisma.config.ts`. Use exactly one config file.
- Only transaction-scoped advisory locks (`pg_advisory_xact_lock`). Never `pg_advisory_lock` or `pg_try_advisory_lock` without `xact`.
- No session state: no `SET`, temp tables, `LISTEN/NOTIFY`, or `search_path`.
- Database time for every persisted time decision: Session expiry and activity, lease expiry, renewal and reclaim, Gemini minute and day windows (day key `America/Los_Angeles` of `now()`), Session creation budget (last 60 s). Use `now()` in SQL. Never compare against a process clock for these.
- Process timers are allowed only for in-flight work of one request: the EXAM_MAX_MS and JOB_MAX_MS deadlines, renewal ticks and renewal timeout, the Gemini call timeout, AUTOPSY_MAX_MS, and the in-memory overall request window. They never decide persisted expiry.
- Interactive transactions stay short, with `maxWait: 10000` and `timeout: 15000`.
- Retry only connection-class errors (P1001, P1002, P2024), and only before any write.
- Pooled transaction behavior with `adapter-neon` is unverified, see gate V-6.

## Examination pipeline and endpoints

`POST /examinations` (`{ patientId, clientRequestId }`) is one synchronous request: idempotency lookup, interrupt orphans, quota, Examination lease, baseline, generation (Gemini or fallback), job lease, execution, classification, persist. It returns the terminal Examination. Do not listen to client `close`: the server finishes after a disconnect.

- Idempotency (Req 7.13): a repeat with the same (Session, clientRequestId) returns the existing Examination, 200 if terminal or 202 with `RUNNING` if still running, and never creates a second one. A unique constraint on `(session_id, client_request_id)` enforces it.
- No Examination slot: 503 `CAPACITY` + `Retry-After`. No job slot (Req 38.4): 503 `CAPACITY` + `Retry-After`, release the Examination lease, leave no `RUNNING` row. P0 has no separate TestRun request.
- `POST /examinations/:id/continue` (after BASELINE_FAILED) gets its own 90 s cap and lease. Autopsy is a separate request with its own 15 s cap and no lease.

Endpoints: `POST /examinations`, `GET /examinations/:id`, `POST /examinations/:id/continue`, `POST /findings/:id/autopsy`, `POST /findings/:id/verify-cure`, `POST /patients/:id/treatment`, `POST /patients/:id/reset`. Also sessions, patients, admit, findings and health. See design 4.1. No Demo_Lab HTTP routes and no Patient delete endpoint. Error statuses are exactly 400, 401, 404, 409, 413, 429, 500, 503 (Req 20.5, amendment C-4). Do not add others. 500 is only for an unexpected internal error: standard envelope with code `INTERNAL_ERROR`, a generic message and `requestId`, and no stack, SQL, payload or internals. Never use 500 for a designed error.

## Timing numbers (all configurable, validated at startup)

| Setting                                                                         | Value                             |
| ------------------------------------------------------------------------------- | --------------------------------- |
| EXAM_MAX_MS / JOB_MAX_MS                                                        | 90 s / 60 s                       |
| FINALIZE_GRACE_MS / EXEC_RESERVE_MS                                             | 5 s / 15 s                        |
| LEASE_TTL_MS / renewal interval / renewal timeout                               | 120 s / 30 s / 10 s               |
| GEMINI_TIMEOUT_MS / AUTOPSY_MAX_MS                                              | 12 s / 15 s                       |
| Retry-After on capacity rejections / on readiness 503                           | 30 s / 3 s                        |
| Frontend timeouts: `POST /examinations` / Autopsy / Verify Cure / probe / other | 105 s / 25 s / 20 s / 10 s / 15 s |
| Awakening max wait / polling interval / polling max                             | 120 s / 1.5 s / 150 s             |

EXAM_MAX_MS covers baseline, test generation, TestRun and classification. It excludes Autopsy. JOB_MAX_MS is a sub-budget inside it.

Startup invariants (refuse to start if violated):

- renewal interval < TTL/2
- JOB_MAX_MS <= EXAM_MAX_MS < TTL
- EXAM_MAX_MS + FINALIZE_GRACE_MS < TTL
- renewal timeout < renewal interval
- GEMINI_TIMEOUT_MS + EXEC_RESERVE_MS < EXAM_MAX_MS
- AUTOPSY_MAX_MS > GEMINI_TIMEOUT_MS
- 1 <= Gemini per-minute cap <= Gemini per-day cap; all limits positive integers
- `FRONTEND_ORIGIN` is an origin with no path, query or trailing slash (https in production)
- EXTERNAL_TESTING_ENABLED is false in P0

The Frontend Examination timeout (105 s) must stay above EXAM_MAX_MS and never below 100 s.

## Limits (Appendix D, design 11; all configurable)

| Limit                                                    | Value                                               |
| -------------------------------------------------------- | --------------------------------------------------- |
| Active Sessions / Session creations / DB size guard      | 200 / 10 per minute / 800 MB (new Sessions get 503) |
| Examination slots / job slots                            | 2 / 2                                               |
| Overall request window (memory, best effort)             | 120 per minute, health exempt                       |
| Executions per Session per 24 h                          | 300 (Examination reserves 11, Verify Cure uses 2)   |
| TestCases per Examination                                | 8 to 10 (fallback emits 9)                          |
| Request body / stored TestCase payload                   | 16 KB / 4 KB                                        |
| Stored response body / stack / AI prompt / AutopsyReport | 8 KB / 4 KB / 24 KB / 16 KB                         |
| Gemini per minute / per day / max output tokens          | 5 / 100 / 2048                                      |

## Environment variables

- Only `NEXT_PUBLIC_API_BASE_URL` is public (https origin, no trailing slash). Every other variable is secret or private.
- Never add other `NEXT_PUBLIC_*` names, especially names matching KEY, SECRET, TOKEN, PASSWORD, DATABASE or URL_UNPOOLED.
- Backend env is validated by Zod at startup. Missing DB variables fail startup. Never print values.
- `.env.example` holds placeholders only.

## Gemini

- Model `gemini-2.5-flash`, structured JSON output via a response schema. Zod still validates every response.
- Free-tier limits are unverified, see gate V-4. Caps (5 per minute, 100 per day) must stay below the numbers read from Google AI Studio before enabling.
- SDK package, abort support and the "Legacy" `generateContent` label are unverified (V-4).
- `GEMINI_API_KEY` exists only on the Backend. Absent key means fallback only, and the app must still start.
- Retries 0. Quota counters live in the database, not in memory. A count is consumed before the call and never refunded.
- Any Gemini failure produces the fallback, never an HTTP error. Reason categories (Req 9.8): timeout, invalid output, rate limit, not configured, time budget, provider error (any non-429 error status).
- Within an Examination, skip Gemini with "time budget" when the remaining budget is below GEMINI_TIMEOUT_MS + EXEC_RESERVE_MS (27 s). Autopsy skips it when its remaining 15 s deadline is below GEMINI_TIMEOUT_MS.

## Static export (Frontend)

- `output: 'export'`, `trailingSlash: true`, `images.unoptimized: true`. Routes: `/` and `/help/`.
- No API routes, middleware, rewrites, redirects, server actions, ISR, default image optimizer, or dynamic routes.
- Selection lives in client state and query params (`/?patient=<uuid>`), mirrored with `history.replaceState`.
- `localStorage` and `window` only inside effects. `useSearchParams` inside `<Suspense>`.
- Call the API by its public HTTPS URL, never relative `/api`.

## Render Free behavior

- Backend sleeps after 15 minutes idle, takes about 1 minute to wake, and can restart at any time.
- No keep-alive pings. Health check path is `/health/live` (no DB).
- `prisma migrate deploy` runs at the end of the build command (via a retry script). Migrations must be additive (expand, then contract).
- Neon Free is the database. Never Render Postgres.

## Verification gates V-1 to V-9

Listed in design.md section 14: export build, Render time limit, Free capacity, Gemini limits, Neon limits, Prisma transactions via pooler, pre-deploy and health check effects, Static Site headers, hackathon rules. Anything marked unverified there must be written as "unverified, see gate V-n". Never state it as fact.
