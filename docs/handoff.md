# Handoff (project memory)

Dated 2026-11-20. Read this first in a new session. Never print or copy values from `apps/backend/.env`.

Also know about `docs/learning-log.md`: the running log of concepts the user has learned (newest at the bottom).

## Spec

- Location: `.kiro/specs/sanitarium-chaos/` (`requirements.md`, `design.md`, `tasks.md`). Requirements win over design where they differ.
- Requirements: amendments A-1 to A-14 and clean-ups C-1 to C-5 applied. All decisions D-1 to D-19 resolved; D-8 and D-18 deferred to P1.
- C-4 (approved 2026-11-19): HTTP 500 only for an unexpected internal error, envelope code `INTERNAL_ERROR`, generic message, `requestId`, no internals (Req 20.5).
- C-5 (approved 2026-11-19): D-7 recovery is the Neon SQL Editor (delete the unfinished `_prisma_migrations` row or mark it rolled back) or a fix-forward migration pushed to `main`; no local runs (port 5432 blocked).
- Design: approved. Tasks: `tasks.md`.

## Hackathon

- Deadline 2026-12-04 2:00 PM PT (Devpost shows Dec 5 01:00 GMT+3).
- The project must be newly created in the Oct 30 to Dec 4 period. Judging runs through 2027-01-29.
- License MIT.
- Repo: github.com/Muntasir-Zin-Alabadin/Sanitarium-Chaos, branch `main`. Private until about 2026-12-03, then public. Before making it public: run a full-history gitleaks scan and check that the license shows in the GitHub About section.

## Phase 0 status

- Phase 0 closed 2026-11-19. Checkpoint 0.11 gate passed: frontend static export build and `gate:export` (31/31), unit tests, lint, typecheck, `check:static` and integration tests (local Docker DB) all green.
- Done: 0.1, 0.2 (gate V-1 PASS), 0.3 (gate V-6 PASS), 0.4 (gate V-7 PASS, failure drill passed; build memory not measured), 0.5, 0.6, 0.7, 0.8, 0.9, 0.10, 0.11.
- 0.3 details: Prisma 7.10.1, `@prisma/adapter-neon`, generator `prisma-client` with `moduleFormat = "cjs"`.
- 0.7: the hooks exist as command actions but have not yet been observed firing live.
- 0.4: first Render deploy live; failure drill passed (see `docs/deployment.md`, "Failure drill (task 0.4, 2026-11-19)" and the runbook below it). The drill branch `drill/0.4-failing-migration` was deleted locally and on `origin`. Runbook: a failed migration leaves an unfinished `_prisma_migrations` row that blocks later deploys (P3009); clear it from the Neon SQL editor.

## Phase 1 status

- Done: 1.1 to 1.19.
- 1.12 to 1.15: Properties 16, 18, 19, 20 pass against PostgreSQL 16 (`apps/backend/test/integration/*.property.int.test.ts`). No code bugs found. Property 18 uses `numRuns: 50` (each run makes up to about 20 concurrent HTTP requests). Scope notes: Properties 18 and 20 cover only the endpoints that exist so far; add Apply Treatment and Reset to Property 18, and the Examination and Finding endpoints to Property 20, when Phase 2 adds them.
- 1.2: migration `0001_init` exists (the first real migration; the next Render deploy applies it to Neon). Verify Cure code must insert the VerificationAttempt row before its ExecutionResults in one transaction (FK `execution_result.verification_id`). Deviations are recorded in design 5.2.
- 1.4: env is validated by `validateEnv` in `apps/backend/src/config/env.schema.ts` (pure, used for Property 36 in task 1.6). Startup refuses on invalid env. Local run: `node --env-file=apps/backend/.env apps/backend/dist/main.js`. The local `.env` needs `FRONTEND_ORIGIN` (and `NODE_ENV=development` for an `http://localhost` origin). Render env needs no changes, but `FRONTEND_ORIGIN` must have no trailing slash.
- 1.5 design points:
  - `configureApp` (`apps/backend/src/http/configure-app.ts`) is shared by `main.ts` and the tests, so tests run the same middleware order as production.
  - pino-http is registered early, so 413 (body too large) and malformed JSON responses also carry request ids.
  - An unknown body field returns 400 `UNKNOWN_FIELD`.
  - helmet's `Cross-Origin-Resource-Policy: same-origin` is kept; confirm it does not block the frontend in the cross-origin check (Phase 1 gate).
  - The session log reference hashes the token as UTF-8 SHA-256 hex (first 8 chars). Session_Service must hash the same way.
- 1.6: Property 36 test in `apps/backend/src/config/env-cors.property.test.ts` (fast-check, 100 runs). It passed; no bug found.

- 1.7 design points:
  - `PrismaService` (`apps/backend/src/prisma/prisma.service.ts`) extends the generated PrismaClient with the Neon adapter from `createNeonAdapter` (pool max 5, connect timeout 15 s). Global via `PrismaModule.forRoot()` in AppModule. It connects lazily and disconnects in `onModuleDestroy` (app close, SIGTERM). Tests override the `PrismaService` token with `createTestPrismaClient(url)` (adapter-pg). Interactive transactions must pass `TX_OPTIONS` from `create-prisma-client.ts`.
  - `withDbRetry` (`src/prisma/db-retry.ts`): retries only P1001, P1002, P2024, their driver adapter kinds (`DatabaseNotReachable`, `SocketTimeout`; with adapters a raw query failure arrives as P2010 carrying the kind), `ECONNREFUSED`/`ETIMEDOUT` and its own per-attempt timeout. Default 4 attempts with 0.5/1/2 s waits. The operation calls `attempt.markWrite()` before its first write; nothing is retried after that. The per-attempt timeout is for read-only work only.
  - `GET /health/ready`: `SELECT 1` with 3 attempts (5 s each, 0.5 s and 1 s waits), then `migrationHead` from `_prisma_migrations` (newest finished, not rolled back; `unknown` if unreadable, `none` if empty). Failure: 503 `NOT_READY`, `Retry-After: 3`. Both health routes send `Cache-Control: no-store`. The SessionGuard and request window (later tasks) must skip `/health/*`.
  - Render health check path stays `/health/live` (no DB).

- 1.8: seeds (`apps/backend/src/demo-lab/`) add fields beyond design 3.5.4: `trigger`, `untreatedPassThrough`, a `credentials` rule and `privilegedKeys`.
- 1.9: token utils in `packages/contracts/src/session-token.ts`; SHA-256 hash in `apps/backend/src/session/session-token-hash.ts`; the logger reuses that hash.
- 1.16: API client `apps/frontend/src/lib/api/` (`createApiClient`, `ApiError`, `parseApiBaseUrl`, `getAppApiClient`), token store `apps/frontend/src/lib/session/token-store.ts`, Zustand skeleton `apps/frontend/src/state/`, `ClientStateBootstrap` loads token and `?patient=` in an effect. `next build` fails without a valid `NEXT_PUBLIC_API_BASE_URL` (local builds: set it to `https://example.invalid`). Added dependency `zustand`.

- 1.11 design points:
  - `SessionGuard` (`src/session/session.guard.ts`) is a global `APP_GUARD`. Default access is ACTIVE_SESSION; opt out with `@PublicRoute()` (health, `GET /`, test-only routes) or `@SessionTokenOnly()` (`POST /sessions`). New controllers are protected automatically. Handlers read `@CurrentSessionId()` / `@CurrentTokenHash()` (`src/session/session-access.ts`). Missing header 401 `SESSION_REQUIRED`, malformed 400 `MALFORMED_SESSION_TOKEN` (field `X-Session-Token`), unknown or expired 401 `SESSION_EXPIRED`.
  - `SessionService.createOrResume` follows design 3.4: `pg_advisory_xact_lock`, resume first, delete the expired remnant with the same hash, insert with `now() + make_interval(hours => SESSION_TTL_HOURS)`, then 3 Patients and 3 TreatmentStates via `createMany({ skipDuplicates })` (ON CONFLICT DO NOTHING). Seam for task 3.7: `SESSION_CREATION_LIMITS` (`src/session/session-creation-limits.ts`, currently `NoSessionCreationLimits`), called inside the transaction after the resume lookup and before any write. CleanupService is not wired yet (later task).
  - `touch()` is the throttled UPDATE of design 3.4, not retried. Only Admission calls it so far.
  - `POST /sessions` 201 `created: true` / 200 `created: false`; `GET /session`; `GET /patients` (exactly 3, seed order); `GET /patients/:patientId` (`PatientDetail` with `sourceContext`); `POST /patients/:patientId/admit` (200 `PatientView`). Every view is parsed with its strict contracts schema before it is returned (a mismatch becomes 500).
  - `EmptyBodyDto` (`src/http/dto/empty-body.dto.ts`) is the body for every "empty object only" POST: unknown fields 400 `UNKNOWN_FIELD`, `url` 400 `EXTERNAL_NOT_AVAILABLE`. Reuse it for continue, autopsy, treatment, reset and verify-cure. `PatientIdParams` validates UUID and max 64 chars.
  - `SessionView.quota` is read-only for now: `EXECUTIONS_PER_SESSION_DAY - exec_count` while `exec_window_start + 24 h > now()`, else full; `windowResetsAt` is the window end (or `now() + 24 h` once it lapsed). The quota task may refine this.
  - `PatientsModule` hosts `SessionController` too (SessionView embeds PatientViews; avoids a module cycle).
- Docker Desktop must be running before `pnpm db:test:up` (it was stopped on 2026-11-20 and had to be started).

- 1.17 to 1.19 (frontend):
  - Pure Awakening reducer `apps/frontend/src/state/awakening.ts` (`gateReducer`, events carry `now` and `random`). The store's `gate` slice is its state; `dispatchGate(event)` applies it (`setGateStatus` is gone). Property 34 in `awakening.property.test.ts` passes (100 runs).
  - Components: `FacilityApp` (single polite live region) > `AwakeningGate` (probe and wait timers) > `SessionBootstrap` (token load or replace, `POST /sessions`, `?patient=` restore) > `FacilityShell` (three Patient cards, Admit = state plus `?patient=`). Help page uses `labelForExecutionMode`.
  - Later API callers must pass failures to `reportApiFailure(appStore, error, deps)` (`src/state/gate-actions.ts`): 401 `SESSION_EXPIRED` starts a new Session with a new token and the notice; network, timeout, 502, 504 and non-capacity 503 return to WAKING.
  - Removed gate-era scaffolds `ClientStateBootstrap`, `PatientQueryEcho`, `StoredVisitNotice`. The export gate (`gate/check-export.mjs`, 48 checks) now routes the API origin in Playwright: aborted (Awakening screen, reduced motion static) and a synthetic awake Backend (facility UI, token stored and resumed, Admit mirrors `?patient=`).
  - Local runs without env syntax: `pnpm --filter frontend build:local` and `pnpm --filter frontend gate:export:local` (`scripts/with-local-env.mjs` sets `NEXT_PUBLIC_API_BASE_URL=https://example.invalid` and `PLAYWRIGHT_BROWSERS_PATH=0` only when unset).
  - Focus ring (2 px healthy, 2 px offset) added to the theme (CssBaseline and ButtonBase).

## Phase 2 status

- Done: 2.1 to 2.5 (2026-11-20). Unit tests, Property 13 (unit, 100 runs) and Property 14 (integration against PostgreSQL 16, 100 runs) pass. No seed/design mismatch was found: all 27 rows of design 3.5.6 match the seeds in both states.
- 2.1: `simulate(seed, payload, treatmentState)` in `apps/backend/src/demo-lab/sim-engine.ts`. Pure and total over any value; returns `SimOutcome { status, body, flatline, stackTrace, matchedVulnerabilityId }`. Response bodies: validation 400 `{ error: 'VALIDATION_FAILED', details: [{ field, message }] }` (field `body` for a non-object body), 413 `{ error: 'PAYLOAD_TOO_LARGE', message }`, 401 `{ error: 'INVALID_CREDENTIALS', message }`, leak 400 `{ error: 'DATABASE_ERROR', detail }`. Exported `triggerMatches(seed, payload)` too.
- 2.3: port `apps/backend/src/execution/executor.port.ts` (`Executor`, `ExecutionRequest`, `PatientRef`, `ExecutionResultDraft` = `ExecutionResult` minus `id`, `examinationId`, `testCaseId`, `createdAt`). `DemoLabExecutor` (`src/demo-lab/demo-lab.executor.ts`, provided and exported by `DemoLabModule`) reads `treatment_state` scoped by `patientId` and `sessionId` with `withDbRetry` on every call, throws `TreatmentStateNotFoundError` for a Patient outside the Session and `signal.reason` if the signal is already aborted. It records header `content-type: application/json; charset=utf-8`, and truncates the body to 8 KB and the stack to 4 KB with `truncateUtf8` (`src/execution/truncate.ts`). The orchestrator (2.16) adds ids and `createdAt` when it persists the draft.
- 2.5: `src/demo-lab/seed-results.test.ts`. Note for 2.7: each table row carries its design class (`cls`); the test asserts only the evidence (status, flatline, matchedVulnerabilityId, SQL-like text, no privileged echo). Add `classify(...)` equals `cls` there, and the "2 non-VALID_REJECTION findings per Patient after treatment" count (design 3.5.6), when the Classifier exists.

## Decisions to review (tasks 2.1 to 2.5)

1. `matchedVulnerabilityId` is set whenever the primary rule sees its trigger, in both states, including the untreated Profile known-role pass-through. If a later rule then decides (for example a 400 on `displayName` type, or the 200 S1 echo), that result still carries the id, so `isPrimary` will be true (design 3.5.6: "is in the trigger set, so isPrimary is true"). A payload rejected before the primary rule (body not an object, over 1024 bytes, required field missing) gets no id.
2. Property 13's trigger clause ("VULNERABLE yields the Flatline, TREATED yields the treated 400") is tested only for payloads that reach the primary rule. A triggering payload stopped by an earlier rule (for example `password: null` with no `username`) gets the same earlier-rule result in both states. This follows the ordered rule list of design 3.5.3 and Req 5.9.
3. Profile MASS_ASSIGNMENT: the 3.5.6 table says "add `role:"superadmin"`", but the seed and design 3.5.4 use the exact triggering payload `{"displayName":"Dr. Synthetic","role":"superadmin"}` as the fallback test. Kept the triggering payload (both give 500 then 400).
4. `ExecutionRequest.payload` accepts any (readonly) JSON value instead of only a JSON object (design 3.5.2), so the executor is total over every JSON value (Property 14) and frozen seed payloads can be passed without casts.
5. Payload values the engine echoes are copied through a JSON round trip. A value with no JSON form is left out of the echo; a payload that cannot be serialized at all gets 413 from the size rule. Only parsed JSON reaches the engine in practice.
6. The stack trace is truncated to 4 KB without a separate flag (the contract has only `bodyTruncated`). The fixed synthetic stacks are far below 4 KB.

## Decisions to review (tasks 1.17 to 1.19)

Chosen as the most conservative spec-consistent option; change if you disagree.

1. Jitter versus "delays non-decreasing" (Property 34): each backoff delay is `min(8 s, 1 s x 1.6^n x (0.8 to 1.2))`, then raised to at least the previous delay. Jitter therefore acts during growth; at the cap the delays settle at 8 s.
2. Retry-After on readiness probes is honored for 429 only (design 3.10); a readiness 503 uses the normal backoff.
3. The last wait of a cycle is cut to the time left in the 120 s budget. If that cut makes it shorter than the backoff or a 429 Retry-After, the machine goes to FAILED after the wait without another probe, so Retry-After is never violated and the total wait never exceeds 120 s.
4. Session creation failures after a successful probe (502, 504, network, non-capacity 503, 500, 400) continue the same 120 s cycle, so a Backend that answers readiness but fails `POST /sessions` ends in FAILED instead of looping.
5. Capacity backoff (Session 429 or 503 `CAPACITY`): `Retry-After` (default 30 s, minimum 1 s) x 1.6^k, capped at 120 s (a longer Retry-After still wins), plus 0 to 20 % upward jitter. The capacity notice has no Retry button and no time limit; it retries by itself.
6. A readiness 200 whose body fails the contracts schema counts as "unexpected" waking, not READY.
7. "Your previous session expired" is also shown when a token loaded from storage needed a new Session (`POST /sessions` returned `created: true`), not only after a 401.
8. Admit is client state only (task text). `POST /patients/:id/admit` is not called yet, so Admission does not touch Session activity; wire it in the Phase 2 Patient workspace if wanted (Req 3.5).
9. `?patient=` is restored only if it is one of the Session's three Patients; any other value is removed from the address bar.
10. Under reduced motion the three Awakening messages are shown together as a static list; otherwise one message changes every 4 s.
11. Offline (`navigator.onLine === false`) uses the 8 s capped delay at once.

## Working agreement (2026-11-20)

- Commit and push after a group of tasks, not after each task.
- Short reports: results, decisions needed, lessons.
- Several tasks per turn run one after another (parallel sub-agent runs failed).
- Every task report ends with "What we learned"; those lessons go into `docs/learning-log.md`.

## Next

2.6 (OutcomeRules). Still open in Phase 1: 1.20 to 1.22 (Render deployment of both services, cold start, Phase 1 gate). They need the user: Render dashboard and Static Site setup, env vars (`NEXT_PUBLIC_API_BASE_URL`, `FRONTEND_ORIGIN`), and checking the deployed URLs.

## Environment

- Windows, PowerShell 5.
- Node 24.4 locally; Render uses Node 22. pnpm 10.34.9.
- gitleaks 8.30.1 at `C:/Users/ASUS/AppData/Local/Programs/gitleaks` (repo git config `sanitarium.gitleaksPath` is set).
- uv 0.13.9 at `D:/Tools/uv/bin`.
- Playwright Chromium is installed into `node_modules`. Run the export gate locally with `PLAYWRIGHT_BROWSERS_PATH=0`.
- The VPN blocks Postgres port 5432, so migrations cannot run against Neon locally. The runtime adapter (WebSocket on 443) works.
- Docker is available. The local integration DB uses `TEST_DB_PORT=15432` and `TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:15432/sanitarium_test` (ports 5432 and 55432 refuse to bind). Commands: `pnpm db:local:up` and `pnpm test:integration:local` (they run `scripts/test/with-local-db.mjs`, which sets those two variables only when unset, so no shell env syntax is needed), `pnpm db:test:down`. CI keeps using `pnpm db:test:up` / `pnpm test:integration` on port 5432.
- Disk: C: about 7 GB free, D: about 1.8 GB free.

## Kiro usage so far (for the write-up, task 6.6)

- Spec workflow (requirements, design, tasks).
- Five steering files, all always included.
- Three File Save hooks as command actions via `scripts/hooks/on-save.mjs`. Per Kiro docs, File Save hooks fire on agent saves, not user saves, and agent actions inject prompts and cost turns.
- fetch MCP server in `.kiro/settings/mcp.json`. Used to read Gemini rate-limit docs, Kiro hook docs, Render Blueprint docs and the Neon Prisma guide. It found the D-7 timeout hint and confirmed that Gemini RPD resets at midnight Pacific and that limits are per project.
- Custom agents `security-review` and `qa-journey` are planned for task 2.32 (not created yet).
- No Powers installed. No Crew.
- Evidence notes live in `docs/kiro-evidence/`.

## Open follow-ups

- Read the Gemini free-tier RPM and RPD for `gemini-2.5-flash` in Google AI Studio (gate V-4).
- Check whether `gemini-2.5-flash` is still a current model.
- The design should state that Gemini limits apply per project.
- Social Blitz and Blog bonus prizes are optional; posts must go out before Dec 4.
- Phase 4 needs the V-4 fetch check of Gemini docs before task 4.1.

## User preferences

- Concise answers. Explain new tools simply.
- The user wants to keep learning: after each step, explain briefly what was done and why (one or two plain sentences on the concept).
- Log every "what was done and why" lesson in `docs/learning-log.md` (append under the current date).
- The user does the Render, Neon and GitHub console clicks.
- Agents cannot write `.kiro/settings/`; the user must.
- Never print secrets.
