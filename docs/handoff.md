# Handoff (project memory)

Dated 2026-11-21. Read this first in a new session. Never print or copy values from `apps/backend/.env`.

Also know about `docs/learning-log.md`: the running log of concepts the user has learned (newest at the bottom). Also `docs/ideas-backlog.md`: ideas to revisit that are not in the spec yet (each needs user approval first).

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
  - `SessionView.quota`: `EXECUTIONS_PER_SESSION_DAY - exec_count` while `exec_window_start + 24 h > now()`, else full; `windowResetsAt` is the window end (or `now() + 24 h` once it lapsed). Writes are in `ExecutionQuotaService` (task 3.6).
  - `PatientsModule` hosts `SessionController` too (SessionView embeds PatientViews; avoids a module cycle).
- Docker Desktop must be running before `pnpm db:test:up` (it was stopped on 2026-11-20 and had to be started).

- 1.17 to 1.19 (frontend):
  - Pure Awakening reducer `apps/frontend/src/state/awakening.ts` (`gateReducer`, events carry `now` and `random`). The store's `gate` slice is its state; `dispatchGate(event)` applies it (`setGateStatus` is gone). Property 34 in `awakening.property.test.ts` passes (100 runs).
  - Components: `FacilityApp` (single polite live region) > `AwakeningGate` (probe and wait timers) > `SessionBootstrap` (token load or replace, `POST /sessions`, `?patient=` restore) > `FacilityShell` (three Patient cards, Admit = state plus `?patient=`). Help page uses `labelForExecutionMode`.
  - Later API callers must pass failures to `reportApiFailure(appStore, error, deps)` (`src/state/gate-actions.ts`): 401 `SESSION_EXPIRED` starts a new Session with a new token and the notice; network, timeout, 502, 504 and non-capacity 503 return to WAKING.
  - Removed gate-era scaffolds `ClientStateBootstrap`, `PatientQueryEcho`, `StoredVisitNotice`. The export gate (`gate/check-export.mjs`, 48 checks) now routes the API origin in Playwright: aborted (Awakening screen, reduced motion static) and a synthetic awake Backend (facility UI, token stored and resumed, Admit mirrors `?patient=`).
  - Local runs without env syntax: `pnpm --filter frontend build:local` and `pnpm --filter frontend gate:export:local` (`scripts/with-local-env.mjs` sets `NEXT_PUBLIC_API_BASE_URL=https://example.invalid` and `PLAYWRIGHT_BROWSERS_PATH=0` only when unset).
  - Focus ring (2 px healthy, 2 px offset) added to the theme (CssBaseline and ButtonBase).

- Deployed checks (2026-11-20/21):
  - CORS preflight from the allowed origin: pass. Preflight from a wrong origin (no `allow-origin` line): pass.
  - Site headers: `nosniff` and HSTS present; CSP missing (task 1.20 to add).
  - Deployed journey: Ledger/Transfer and Authentication/Login PASS end to end, with telemetry "CURE VERIFIED FOR THE TESTED PAYLOAD".
  - Profile/Update run incomplete: the Autopsy was requested on a non-primary finding, so Apply Treatment never appeared; Verify Cure correctly FAILED under VULNERABLE. To redo.
  - Cold-start timing: pending.

- 1.20 code done (2026-11-21), task not marked done: it needs the deployed check below (gate V-8).
  - Delivery: both. A `<meta http-equiv="Content-Security-Policy">` in every exported HTML file (written by `apps/frontend/scripts/apply-csp.cjs`, logic in `scripts/csp.cjs`) carries `default-src 'self'; script-src 'self' <sha256 of each inline script>; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' <NEXT_PUBLIC_API_BASE_URL>; base-uri 'self'; form-action 'self'; object-src 'none'`. A render.yaml Static Site header `Content-Security-Policy: frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'` adds `frame-ancestors` (a meta policy cannot set it). The browser enforces both policies.
  - The step runs in `pnpm build` (`next build && node scripts/apply-csp.cjs`), which is what the Render build command runs (`pnpm --filter "frontend..." run build`), and in `build:local`, the export gate and `pnpm e2e:local`. It fails the build if `NEXT_PUBLIC_API_BASE_URL` is not an https origin (http only for loopback).
  - Eval: Zod 4 probes `new Function("")` when each `z.object` is built (module load of contracts), which the CSP reports as `script-src blocked eval`. `packages/contracts/src/zod-config.ts` sets `z.config({ jitless: true })` as a side effect and is the first import of `index.ts`; `sideEffects` in contracts' package.json lists `./dist/zod-config.js` so the bundler keeps it.
  - Gate: `gate:export:local` 142/142, zero CSP violations on every page, and an injected inline script is blocked. `pnpm e2e:local` passes for all three Patients with the CSP meta present and zero violations.
  - After the next push, the user checks: (1) `curl.exe -I https://sanitarium-web.onrender.com/` shows `content-security-policy: frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'` next to `x-content-type-options: nosniff` (if missing, Render does not apply the header, gate V-8; the meta still protects everything except framing). (2) View source of the page: one CSP meta tag with `connect-src 'self' https://sanitarium-api.onrender.com`. (3) Open the site, browser DevTools Console: no "Refused to ..." CSP messages during the Awakening screen and a full journey (Admission to Recovery). Then mark 1.20 done.

## Phase 2 status

- Done: 2.1 to 2.31 and 2.33 (2.16 to 2.33 on 2026-11-21; 2.32 still open). 2.1 to 2.5: Unit tests, Property 13 (unit, 100 runs) and Property 14 (integration against PostgreSQL 16, 100 runs) pass. No seed/design mismatch was found: all 27 rows of design 3.5.6 match the seeds in both states.
- 2.1: `simulate(seed, payload, treatmentState)` in `apps/backend/src/demo-lab/sim-engine.ts`. Pure and total over any value; returns `SimOutcome { status, body, flatline, stackTrace, matchedVulnerabilityId }`. Response bodies: validation 400 `{ error: 'VALIDATION_FAILED', details: [{ field, message }] }` (field `body` for a non-object body), 413 `{ error: 'PAYLOAD_TOO_LARGE', message }`, 401 `{ error: 'INVALID_CREDENTIALS', message }`, leak 400 `{ error: 'DATABASE_ERROR', detail }`. Exported `triggerMatches(seed, payload)` too.
- 2.3: port `apps/backend/src/execution/executor.port.ts` (`Executor`, `ExecutionRequest`, `PatientRef`, `ExecutionResultDraft` = `ExecutionResult` minus `id`, `examinationId`, `testCaseId`, `createdAt`). `DemoLabExecutor` (`src/demo-lab/demo-lab.executor.ts`, provided and exported by `DemoLabModule`) reads `treatment_state` scoped by `patientId` and `sessionId` with `withDbRetry` on every call, throws `TreatmentStateNotFoundError` for a Patient outside the Session and `signal.reason` if the signal is already aborted. It records header `content-type: application/json; charset=utf-8`, and truncates the body to 8 KB and the stack to 4 KB with `truncateUtf8` (`src/execution/truncate.ts`). The orchestrator (2.16) adds ids and `createdAt` when it persists the draft.
- 2.5: `src/demo-lab/seed-results.test.ts`. Since 2.7 it also asserts `classify(...)` equals the design class of every row in both states, and the count of non-VALID_REJECTION findings per Patient (3 untreated, 2 treated, design 3.5.6).
- 2.6 to 2.15 done (2026-11-20). Properties 1, 2, 3, 4, 5 and 28 pass (unit, 100 runs each). No code bug found by the properties; one unit test exposed a wrong discard reason (an over-long `payloadJson` was reported as `invalid_item`), fixed to `payload_too_large`.
- 2.6: `expectedFor(category, seed)` in `src/generation/outcome-rules.ts` (own-property read of `seed.contract`, default `NO_SERVER_ERROR`, returns a fresh object).
- 2.7: `classify(testCase, result, seed)` in `src/classification/classifier.ts`. Input types carry only category, expectedOutcome, payload / status, body, flatline / privilegedKeys, so AI notes and `meta` cannot be read. The orchestrator (2.16) sets `isPrimary` from `meta.matchedVulnerabilityId === seed.primaryVulnerability.id`.
- 2.10: `fallbackTests(seed, examinationId)` in `src/generation/fallback-generator.ts`; ids from `uuidV5` (`src/generation/uuid-v5.ts`, node:crypto SHA-1, checked against the Python-docs and `www.example.com` DNS vectors; no uuid package). Payloads deep-copied with `cloneJson`.
- 2.12: `acceptAiTests(raw, seed, examinationId)` in `src/generation/accept-ai-tests.ts` returns `{ testCases, source (AI_GENERATED | MIXED | DETERMINISTIC_FALLBACK), fallbackReason, discards [{ ordinal, reason }] }` (matches `GenerationView`). Strict schemas in `src/generation/raw-tests.schema.ts`. `TestGenerator` (`src/generation/test-generator.ts`, `GenerationModule`) returns the fallback with `NOT_CONFIGURED`; `GenerationModule` is not imported by AppModule yet (2.16 does). `labelForGenSource` added to contracts.
- Note for 2.16: TestCase payloads can carry an own `__proto__` key (kept for exact replay). Zod record parsing drops that key, so persist the object returned by the generator, not a `TestCase.parse` copy; use `TestCase.safeParse` only as a check.

- 2.16 done (2026-11-21). `ExaminationOrchestrator` (`src/examination/examination.orchestrator.ts`), `ExaminationViewService`, `ExaminationsController`, `ExaminationModule` (imported by AppModule; imports SessionModule, DemoLabModule, GenerationModule). Endpoints: `POST /examinations` (200 terminal, 202 RUNNING on a repeated clientRequestId), `GET /examinations/:id`, `POST /examinations/:id/continue` (EmptyBodyDto), `GET /patients/:patientId/examinations?limit=1..10`. DTOs in `src/http/dto/examination.dto.ts`; `isUniqueViolation` in `src/prisma/prisma-errors.ts`; `executionResultData` / `toExecutionResultView` in `src/execution/execution-result.mapper.ts`; pure `matchesExpectedBaseline` in `src/examination/baseline-match.ts` (Verify Cure 2.23 reuses it). TestCases are persisted from the generator's own objects (own `__proto__` keys survive in the DB); views are parsed with the strict contracts schema, so responses drop that key.
  - Phase 3 seams (not built): orphan interruption, quota, EXAMINATION and JOB leases attach in `start`/`insertRunning`; EXAM_MAX_MS / JOB_MAX_MS abort the `AbortController` in `runPipeline`.
  - Property 20 now also covers `POST /examinations` (A's Patient id), `GET /patients/:id/examinations`, `GET /examinations/:id` and `POST /examinations/:id/continue` (A's Examination id); each case runs one Examination for A. Still to add: Finding endpoints, treatment and reset.
  - Integration tests: `test/integration/examination.int.test.ts` (full run per seed vs design 3.5.6 classes, BASELINE_FAILED then continue, idempotency 200/202, 409, client disconnect, 400/404/401 inputs). First run after `db:local:up` once failed two old suites with P1001 during migrate (container just started); the rerun was green.

- 2.17 to 2.20 done (2026-11-21). `TreatmentService` (`src/treatment/treatment.service.ts`), `TreatmentController`, `TreatmentModule` (imported by AppModule; imports SessionModule, DemoLabModule). Endpoints `POST /patients/:patientId/treatment` (200 `ApplyTreatmentResponse`) and `POST /patients/:patientId/reset` (200 `ResetPatientResponse`), body `EmptyBodyDto`, params `PatientIdParams`, both call `SessionService.touch` after success.
  - One interactive transaction each: `SELECT ... FROM treatment_state JOIN patient ... FOR UPDATE OF t` (404 if not in the Session; 400 `NOT_APPLICABLE` with `TREATMENT_NOT_APPLICABLE` when `seed_key` is null, P1 only), then 409 `EXAMINATION_IN_PROGRESS` if a RUNNING Examination exists, then the idempotent check. Apply sets `treatment_id = seed.treatment.id`; reset inserts the ResetEvent, sets VULNERABLE, version+1, reset_epoch+1, `treatment_id = NULL`, then prunes ResetEvents above `DEFAULT_LIMITS.resetEventsRetainedPerPatient` (50) for that Patient, oldest first. Responses are parsed with the strict contracts schemas.
  - Properties 10 (100 runs), 11 (30 runs, concurrency) and 12 (100 runs) pass against PostgreSQL 16: `test/integration/treatment-model.property.int.test.ts`, `treatment-concurrency.property.int.test.ts`, `reset-history.property.int.test.ts`. Examples in `treatment.int.test.ts` (idempotent apply, reset no-op, 409 while RUNNING, prune to 50, 400/404/401 inputs). No code bug found.
  - Property 18 now also races apply and reset; Patient rows must stay unchanged in every case, Treatment_State rows only when no treatment op ran. Property 20 now also covers treatment and reset with B's token (A optionally treated first) and checks A's Treatment_States and ResetEvents are unchanged. Still to add to Property 20: Finding endpoints (autopsy 2.21, verify-cure 2.23).
  - Property 12 inserts AutopsyReport and VerificationAttempt history rows directly (placeholder `report` JSON), because those services arrive in 2.21 and 2.23.

- 2.21 done (2026-11-21). `FindingsModule` (`src/findings/`, imported by AppModule; imports SessionModule, DemoLabModule): `AutopsyService.getOrCreate`, `FindingViewService`, `FindingsController`. Endpoints `POST /findings/:id/autopsy` (EmptyBodyDto, 200 `AutopsyView`, touches activity) and `GET /findings/:id` (200 `FindingDetailView`). Params `FindingIdParams` (`src/http/dto/finding.dto.ts`). Pure `deterministicAutopsy(input)` in `src/findings/deterministic-autopsy.ts` (primary: `seed.autopsyTemplate` plus `seed.sourceContext` as exact patch; others: per-class root cause and remediation text plus a NestJS framework suggestion, `isExactPatch: false`; no source context: `isExactPatch: false`). Mappers `toFindingView` / `toAutopsyView` / `autopsyReportData` (`finding-view.mapper.ts`) and `toTestCaseView` / `testCaseData` (`src/examination/test-case.mapper.ts`) are now shared with the Examination view and orchestrator. `baseline-match.ts` also exports `matchesExpectedResponse` (content type and body assertions without the status) for Verify Cure.
  - VALID_REJECTION gives 400 `NOT_APPLICABLE` before any write. A repeat returns the stored row; a concurrent loser of the unique `finding_id` insert reads and returns the winner's row.
  - Seam for 4.9: `AutopsyService.generate` (Gemini call, AUTOPSY_MAX_MS deadline, "time budget" skip; the deterministic report is the fallback).
  - Tests: unit `src/findings/deterministic-autopsy.test.ts`; integration `test/integration/findings.int.test.ts` (exact patch equals `GET /patients/:id` source context, repeat and concurrent requests give one row, VALID_REJECTION 400 with no row, 400/404/401 inputs). Property 20 now covers `requestAutopsy` and `getFinding` with A's primary finding id (A optionally requests its Autopsy first) and checks no AutopsyReport is written by B. verify-cure was added in 2.23.

- 2.22 done (2026-11-21). Property 8 passes (100 runs) against PostgreSQL 16: `test/integration/stored-contracts.property.int.test.ts` writes a TestCase (`testCaseData` + `createMany`, the orchestrator path), an ExecutionResult (`executionResultData`) and an AutopsyReport (`autopsyReportData`), reads the rows, maps them (`toTestCaseView`, `toExecutionResultView`, `toAutopsyView`), parses with the strict schemas and compares deep-equal. Bugs found and fixed in `packages/contracts`: the schemas accepted text PostgreSQL cannot store unchanged (U+0000, lone surrogates), counters above the `integer` range, and a `matchedVulnerabilityId` of 65 to 80 characters (column varchar(64)). New exports `isStorableText`, `storedText(max, min)`, `PG_INT_MAX`; JSON strings and keys, TestCase, ExecutionResult and AutopsyReport text use `storedText`; `NonNegativeInt` is capped at `PG_INT_MAX`. AI items with such text are now discarded by the strict parse (Phase 4).

- 2.23 done (2026-11-21). `VerificationModule` (`src/verification/`, imported by FindingsModule; imports DemoLabModule): `VerificationService.verify`, `VerificationViewService` (`forFinding`, `byId`), pure `verificationAssertions` (A1 to A6) and `overallVerdict` in `verify-assertions.ts`. Endpoint `POST /findings/:id/verify-cure` in `FindingsController` (EmptyBodyDto, FindingIdParams, 200 `VerificationView` or `NotCoveredView`, touches activity). `GET /findings/:id` now lists the attempts oldest first.
  - Non-primary finding: 200 NOT_COVERED, no executor call, no row. Primary: replays `testCase.payload` as read from the row (no Zod parse), then the Patient row's `baselinePayload`; A4/A5 use the Patient row's `expectedBaseline` (`matchesExpectedResponse`, `assertionHolds`). One transaction: VerificationAttempt (app-generated ids for it and both results) then `createMany` of the two ExecutionResults with `verification_id`. Treatment snapshot and attempt `reset_epoch` come from the replay meta; `executionModes.before` from the finding's stored result.
  - Seam for 3.6: `VerificationService.reserveExecutions()` (no-op; add the Session id and the 429 there, before any execution).
  - Tests: unit `src/verification/verify-assertions.test.ts` (each seed PASS when treated, FAIL on A1 to A3 untreated, STATE_STABLE, non-JSON body, empty list); integration `test/integration/verification.int.test.ts` (per seed FAIL then PASS, rows and evidence links, `GET /findings/:id` lists both, findings unchanged, NOT_COVERED writes nothing, 404 other Session, 400/401 inputs). Property 20 now covers `verifyCure` (A optionally verifies first; checks no attempt or evidence row is written by B). Properties 6, 7, 9 are tasks 2.24 to 2.26.

- 2.24 to 2.26 done (2026-11-21). Property 6 (unit, `src/verification/overall-verdict.property.test.ts`), Property 7 (`test/integration/verify-not-covered.property.int.test.ts`) and Property 9 (`test/integration/verify-replay-payload.property.int.test.ts`) pass, 100 runs each. Properties 7 and 9 spy `DemoLabExecutor.execute` with call-through; shared fixture `test/helpers/finding-fixture.ts` inserts a TestCase (orchestrator write path), its result and a finding.
  - Bug found by Property 9 and fixed: Prisma's Json input serializer drops own `__proto__` keys on write (`{"":{"__proto__":{}}}` was stored as `{"":{}}`), so the Original_Payload was not stored exactly. New `exactPayloadStatement` in `src/examination/test-case.mapper.ts` rewrites `test_case.payload` from `JSON.stringify` text (one `UPDATE ... FROM unnest(...)`); the orchestrator runs it in the same batch transaction right after `createMany`. Every TestCase writer must do the same (since the `__proto__: null` fix, `testCaseData` stores only a `{}` placeholder). Reads keep the key (the driver uses JSON.parse). `unnest` of array parameters through `adapter-neon` is unverified (covered by gate V-6 only for transactions); check it on the next deploy.

- 2.27 done (2026-11-21). Frontend Examination flow:
  - Pure view-model `apps/frontend/src/lib/examination/view-model.ts`: `resultRows` (baseline first, then TestCases by ordinal; NOT EXECUTED rows with no class, latency or mode), `FAILURE_CLASS_DISPLAY` (icon + text + tone), `FALLBACK_REASON_TEXT`, `generationSourceLabel`, `stageList`, `stoppedNotice`, `telemetryState` (IDLE, RESET, FLATLINE, ADVERSE, STABLE from recorded results; no RECOVERED yet), `examinationAnnouncement`.
  - Store slices `examination.byPatient` (view, pending, clientRequestId, error), `findings.byId`, `announcement`; actions in `src/state/examination-actions.ts` (`beginExamination`, `continueExamination`, `loadLatestExamination`, `admitPatient`, `examinationErrorText`) take the store, a client and `ActionDeps` (`browserDeps` in the app). Failures go through `reportApiFailure` first.
  - Components `src/components/examination/` (`ExaminationPanel`, `ExecutionResultsView`, `FindingsList`, `ClassChip`, `TelemetryStatusLine`, `UntrustedText`/`Disclosure`) and `src/components/patient/PatientWorkspace.tsx`, mounted by FacilityShell for the admitted Patient. FacilityApp's single polite region shows `announcement` while ACTIVE, else the gate text.
  - Admit now also calls `POST /patients/:id/admit` and stores the returned PatientView (decision 1.17-1.19 #8 resolved). A `?patient=` restore does not call admit.
  - No jsdom or Testing Library is installed, so tests cover the pure view-model and the actions (with `createApiClient` over a fake fetch); fixture `src/lib/examination/__fixtures__/examination.ts`. The export gate (64 checks) now answers admit and `POST /examinations` with a synthetic COMPLETED view and checks labels, NOT EXECUTED, class chip text, body as text, telemetry line, the live region, the word "real" and no horizontal scroll at 360 px.
  - Not done here: 202 polling and timeout re-send (3.14), large EKG and Watcher (Phase 5). Autopsy/treatment/Verify Cure panels and BEFORE RESET markers were added in 2.30.

- 2.28 and 2.29 done (2026-11-21). Properties 15 and 38 pass (100 runs each), no bug found. Both render the actual components with `react-dom/server` `renderToStaticMarkup` in the Node Jest environment (no jsdom, no new dependency); helper `renderMarkup` (fresh Emotion cache per render), `escapeHtmlText` oracle and `unescapeHtmlText` in `src/components/examination/__fixtures__/static-markup.tsx`. Property 15 (`execution-mode-label.property.test.tsx`) checks `labelForExecutionMode`, `resultRows` and the rendered Mode cells against a literal label table, with other fields, decoy label fields and env vars varied. Property 38 (`untrusted-text.property.test.tsx`) renders `ExecutionResultsView` plus `FindingsList` with generated strings and with placeholders and requires the markup to equal the placeholder markup with each placeholder replaced by its escaped string. Reuse this pattern for the 2.30 panels (Autopsy text, code compare).

- 2.30 done (2026-11-21). Frontend Autopsy, treatment, reset and Verify Cure panels:
  - Pure view-model `apps/frontend/src/lib/care/view-model.ts`: exact labels (`APPLY_TREATMENT_LABEL`, `NOT_COVERED_LABEL`, `BEFORE_RESET_LABEL`), `isBeforeReset(itemEpoch, currentEpoch)` (use it for Property 37, task 2.31), `primaryFinding`, `showApplyTreatment` (primary finding and an Autopsy exists, Req 17.1), `treatmentCopy`, `treatmentResultNotice` / `resetResultNotice` (from the response), `autopsyDisplay`, `VERIFY_RESULT_DISPLAY` (icon + text + tone), `verificationEvidence` (mode labels from the attempt's `executionModes` via `labelForExecutionMode`), `treatmentSnapshotText`, `latestVerification`, `verifyAnnouncement`. `telemetryState(treatment, view, verifications)` in the examination view-model now has RECOVERED.
  - Store slice `care` (`byFinding`: autopsy, verifications, notCovered, loaded, pending, error; `byPatient`: apply/reset pending, notice, error) plus `setPatientTreatment`, `updateFindingCare`, `updateTreatmentOp`. Actions in `src/state/care-actions.ts`: `requestAutopsy`, `loadFindingDetail` (`GET /findings/:id` once for the primary finding, silent on failure), `verifyCure` (appends the attempt and refreshes the Patient's Treatment_State from its snapshot when not older), `applyTreatment`, `resetPatient`, `careErrorText`, `copyToClipboard`. Failures go through `reportApiFailure` first; announcements use the single live region.
  - Components `src/components/care/`: `AutopsyPanel` (deterministic observation and interpretation blocks, root cause, remediation, evidence, `CodeCompare` with `CopyButton`), `TreatmentControls`, `ResetControl` (MUI Dialog), `VerifyCurePanel` (latest attempt: PASS/FAIL chip, before | after grid, assertion table stacked under 600 px, NOT COVERED list; history newest first with Treatment_State and BEFORE RESET). `FindingsList` gained optional `currentResetEpoch`, `selectedFindingId`, `onSelectAutopsy` (BEFORE RESET chip, "does not resolve" line, Open Autopsy button). `PatientWorkspace` wires them; the Autopsy panel defaults to the primary finding.
  - Tests: `src/lib/care/view-model.test.ts`, `src/state/care-actions.test.ts`, static-markup `src/components/care/care-panels.test.tsx`; fixtures `src/lib/care/__fixtures__/care.ts`. The export gate (95 checks) now answers Autopsy, `GET /findings/:id`, treatment, reset and verify-cure with a small synthetic Treatment_State and checks the full care flow (copy via clipboard, RECOVERED line, dialog focus trap, BEFORE RESET, no "real"/"secure", no scroll at 360 px).

- 2.31 done (2026-11-21). Property 37 passes (100 runs), no bug found: `apps/frontend/src/components/care/before-reset.property.test.tsx` checks `isBeforeReset` and the rendered `FindingsList` and `VerifyCurePanel` markup (latest attempt and every history item) against a literal oracle. Item epochs cluster around the current epoch; timestamps, treatment state, version, result, failure class, primary flag and the recorded `beforeReset` flag vary as decoys. Each attempt must also show the snapshot sentence built from its stored snapshot (Req 19.6).

- 2.33 done (2026-11-21). Local-stack Playwright journey passes for all three Patients (about 7 s of browser time; the whole run with builds is about 1 to 2 minutes).
  - How to run: `pnpm db:local:up`, then `pnpm e2e:local` (`scripts/e2e/run-journey.mjs`). It creates `sc_e2e_<random>` on the local PostgreSQL (default admin URL port 15432; override `E2E_DATABASE_ADMIN_URL`), runs `prisma migrate deploy` with `DATABASE_URL_UNPOOLED` set to it, builds contracts and backend (`E2E_SKIP_BACKEND_BUILD=1` skips), starts `apps/backend/dist/main.js` on a free port with NODE_ENV=development, `DATABASE_DRIVER=pg`, no GEMINI_API_KEY (removed from the inherited env), EXTERNAL_TESTING_ENABLED=false, LOG_LEVEL=warn, FRONTEND_ORIGIN=`http://localhost:<web port>`; builds the frontend with `NEXT_PUBLIC_API_BASE_URL=http://localhost:<api port>` (this overwrites `apps/frontend/out`), serves `out/` with a node:http server, and runs `apps/frontend/e2e/journey.spec.mjs` (config `apps/frontend/e2e/playwright.config.mjs`, Chromium, 1 worker, `PLAYWRIGHT_BROWSERS_PATH=0` unless set). `E2E_PATIENTS=Ledger/Transfer` limits the Patients. Children are stopped and the database dropped on exit, failure or Ctrl+C. Traces of failures go to `apps/frontend/test-results/e2e` (git-ignored).
  - Steps per Patient: Admission, Baseline (2xx, Examination COMPLETED), tests labeled DETERMINISTIC FALLBACK (badge, reason "not configured", all 9 rows), Execute (10 rows in CONTROLLED IN-PROCESS SIMULATION, none NOT EXECUTED), Flatline as text, Autopsy (DETERMINISTIC FALLBACK, exact patch), Apply Treatment, Verify Cure PASS with before (500 flatline) and after (4xx replay, 2xx baseline), Recovery text, and a separate step: valid baseline after treatment (Verify Cure baseline assertion plus a new Examination whose baseline is 2xx under TREATED). No page errors.
  - Backend: new env `DATABASE_DRIVER` (`neon` default, `pg` refused when NODE_ENV=production), `createRuntimeAdapter` in `src/prisma/create-prisma-client.ts` loads `@prisma/adapter-pg` by dynamic import only on the `pg` path (it stays a devDependency). `.env.example` documents it.
  - CI: new job `e2e` (postgres:16 service on 5432, `E2E_DATABASE_ADMIN_URL`, `PLAYWRIGHT_BROWSERS_PATH=0`, installs Chromium, runs `pnpm e2e:local`, uploads traces on failure). Not yet observed running on GitHub (no push in this task).

## Phase 3 status

- 3.1 done (2026-11-21). `LeaseService` (`src/lease/lease.service.ts`), `LeaseModule` (imported by AppModule so the startup reclaim runs; not used by the orchestrator yet, task 3.4).
  - API: `acquire(kind, refId = null): LeaseHandle | null` (null means all slots held: the caller answers 503 CAPACITY), `renew(handle): LeaseHandle | null` (null means lost), `release(handle): boolean`, `reclaimExpired(kind?): number`. `LeaseHandle = { id, kind, ownerToken, expiresAt }`; `kind` is `'EXAMINATION' | 'JOB'`. Pure helpers `newOwnerToken()` (16 random bytes hex), `leaseLimit(config, kind)` (MAX_CONCURRENT_EXAMINATIONS, MAX_ACTIVE_JOBS), `leaseLockKey(kind)` (`lease:<kind>`).
  - SQL follows design 3.13: acquire is one TX_OPTIONS transaction with `pg_advisory_xact_lock(hashtext('lease:' || kind))`, lazy `DELETE ... expires_at <= now()`, conditional `INSERT ... SELECT ... WHERE count < limit`. TTL `LEASE_TTL_MS / 1000` seconds via `make_interval(secs => ...)`. Only acquire is retried (`withDbRetry`, `markWrite()` before the DELETE, so only the lock step is retried); renew, release and reclaim are single writes, not retried.
  - Startup reclaim: `onApplicationBootstrap` starts `reclaimExpired()` in the background (exposed as `startupReclaim`, never rejects) so a waking database never delays or fails startup; a failure logs only the error name.
  - Tests: unit `src/lease/lease.service.test.ts` (token format and uniqueness, limits, lock keys, startup reclaim failure is swallowed and not leaked); integration `test/integration/lease.int.test.ts` (acquire to the limit then null, per-kind limits, TTL applied by the database, renew owner only and no renew after release, release owner only, short-TTL reclaim by database time with no resurrection, `reclaimExpired` keeps unexpired rows, startup reclaim through the full app).
  - Not done here: orphan interruption (`RUNNING` without unexpired lease becomes INTERRUPTED) and the reclaim on `GET /examinations/:id` are task 3.4.

- 3.4 done (2026-11-21). Leases, deadlines, renewal and orphan interruption on the orchestrator.
  - `ExaminationRun` (`src/examination/examination-run.ts`): one AbortController per run, EXAM_MAX_MS deadline armed at construction (right after the EXAMINATION lease), JOB_MAX_MS armed by `addJobLease`, both abort with `DeadlineError(scope)`. Self-rescheduling renewal ticker (next tick scheduled after the previous renewal succeeds); each tick renews every held lease raced against LEASE_RENEW_TIMEOUT_MS; failure, zero rows or timeout aborts with `LeaseLostError`. `race(promise)` rejects on abort, `withinGrace(promise)` waits at most FINALIZE_GRACE_MS, `dispose()` clears every timer and releases job then Examination lease with the owner token (failures logged with lease id and kind only). Timers come from the `RUN_TIMERS` port (`SYSTEM_TIMERS` in production); tests pass `ManualTimers` (`src/examination/manual-timers.fixture.ts`). Property 31 (3.5) should reuse both.
  - Orchestrator order (START): idempotency lookup, `OrphanInterruptionService.forPatient`, EXAMINATION lease (refId = an app-generated Examination id; no slot: 503 CAPACITY, `limit.name examination_slots`, Retry-After RETRY_AFTER_SECONDS, nothing written), RUNNING insert with `lease_id`, baseline, generation, JOB lease, TestCases persisted with `job_lease_id`, cases, finish. CONTINUE takes its own EXAMINATION lease before BASELINE_FAILED goes back to RUNNING. No job slot: 503 CAPACITY (`active_jobs`), START deletes the RUNNING row (cascade removes the baseline result), CONTINUE goes back to BASELINE_FAILED, then the Examination lease is released.
  - Abort handling: executor and generator awaits are raced against the signal; `throwIfAborted()` between steps and TestCases; DB writes are never raced. Deadline: ABORTED_TIMEOUT with `abort_reason` `time_limit` (Examination) or `job_time_limit` (job). Lost lease: INTERRUPTED `lease_lost`. Unexpected error: INTERRUPTED `internal_error`. `finish` computes `not_executed_count = planned_count - executed_count` in SQL. The per-TestCase transaction first increments `executed_count` only `WHERE status = 'RUNNING'` and rolls back otherwise.
  - Orphans (`src/examination/orphan-interruption.service.ts`): RUNNING with no unexpired lease (`lease_id` missing or expired by `now()`) becomes INTERRUPTED `lease_expired` with not-executed counts. Runs on `GET /examinations/:id` (only when the row is RUNNING, so also on idempotent repeats), before start and continue (per Patient), and at startup in the background (`startupInterruption`, never rejects).
  - Treatment/reset 409 now requires a RUNNING row whose lease is unexpired (read only; it does not interrupt the orphan).
  - Tests: unit `src/examination/examination-run.test.ts` (deadlines, renewal success, zero rows, failure, timeout, race, grace, dispose); integration `test/integration/examination-run.int.test.ts` (Examination deadline during generation, job deadline after 2 of 9 cases with 2 results and 7 not executed, renewal extends both leases in the DB then a deleted lease gives `lease_lost`, no Examination slot, job-slot rejection on start and on continue, orphan with a 400 ms TTL lease blocks treatment until it expires then becomes INTERRUPTED, start and startup interrupt orphans; leases always 0 and no timers left). `examination.int.test.ts` now asserts 0 leases after each full run, gives its RUNNING fixtures a live lease and uses 4 slots for the concurrent idempotency race. `treatment.int.test.ts` gives its RUNNING row a live lease and checks an orphan does not block.
  - Property 24 note: the clause "after any Examination outcome the lease is released by its owner" is covered by these drills; add it to Property 31 (3.5) if wanted.

- 3.5 done (2026-11-21). Property 31 passes (100 runs, about 12 s) in `test/integration/examination-pipeline.property.int.test.ts`; no code bug found. One app with RUN_TIMERS delegating to a fresh `ManualTimers` per run (new getter `time`); wrappers with call-through on `DemoLabExecutor.execute`, `TestGenerator.generate` and `LeaseService.renew`. Timings EXAM 90 s, JOB 60 s, renewal 25 s, renewal timeout 9 s; slow-step delays are `k*1000+1` ms so no two timer events tie. The driver advances the clock timer by timer, waits for real renewals to return, and stops as soon as the run's signal is aborted. Oracle predicts status, abort reason, planned/executed counts, baseline presence and the exact end clock. Also checked: a duplicate `clientRequestId` while parked gives 202 with the same id and afterwards 200 with an equal view and one row; findings only on executed cases; leases 0, timers 0, no RUNNING row. Every run creates a new Session (one Examination each, so the 3.6 per-Session quota is not reached), but 3.7 (10 Session creations per minute) will reject most of the 100 creations: raise that limit through a `createTestConfig` override in this test when 3.7 lands.

- 3.6 done (2026-11-21). `ExecutionQuotaService` (`src/session/execution-quota.service.ts`, provided and exported by SessionModule; VerificationModule now imports SessionModule).
  - `reserve(sessionId, amount)`: one conditional `UPDATE session` that adds `amount` to `exec_count` (or restarts the window at `now()` with `exec_count = amount` once `exec_window_start + 24 h <= now()`) only while the window total stays `<= EXECUTIONS_PER_SESSION_DAY`; returns an `ExecutionReservation` holding the window start. Zero rows: 429 `RATE_LIMITED`, `limit = { scope: 'session', name: 'session_execution_quota', store: 'database', limit, windowSeconds: 86400, remaining, resetsAt }`, `retryAfterSeconds` = ceil(seconds until the window end by `now()`, minimum 1), which the filter sends as `Retry-After`. If the Session expired meanwhile: 401 `SESSION_EXPIRED`.
  - `ExecutionReservation.recordExecution()` before every executor call (throws `QuotaOverrunError` past the reserved amount); `settle(reservation)` in `finally` refunds `amount - used` with `exec_count = GREATEST(0, exec_count - n)` only while `exec_window_start` is still the reserved window; it never throws (a failed refund is logged and over-counts). Reserve and refund are writes and are not retried.
  - Seams: orchestrator START reserves `EXECUTION_RESERVATION.START` (1 + `DEFAULT_LIMITS.testCasesMax` = 11) after the orphan interruption and before the EXAMINATION lease; CONTINUE reserves 10 (no baseline). A job-slot 503 calls `discardUsage()` (the withdrawn START row and its baseline result are deleted), so all of it is refunded; an Examination-slot 503 used nothing. Verify Cure reserves 2 after the NOT_COVERED and 404 checks (they reserve nothing).
  - `SessionService.readActive` (SessionView.quota) uses the same window rule and constant `QUOTA_WINDOW_SECONDS`.
  - Tests: unit `src/session/execution-quota.service.test.ts`; integration `test/integration/execution-quota.int.test.ts` (429 metadata, Retry-After against the database clock, nothing written; fallback run counts 10 and SessionView agrees; Verify Cure counts 2 and gives 429 with 1 left; job-slot 503 refunds all; open window near its end gives 429 with Retry-After about 60 s, a window ended by database time admits and restarts; three concurrent Examinations with room for two give 200, 200, 429 and the counter peaks at exactly 22; ten concurrent service reservations of 11 against 50 admit exactly 4). Property 25 (task 3.9) is not written yet.

- 3.7 done (2026-11-21). Session creation limits and the overall request window.
  - `DatabaseSessionCreationLimits` (`src/session/session-creation-limits.ts`) replaces `NoSessionCreationLimits` behind `SESSION_CREATION_LIMITS`. One read inside the create transaction (after the global lock and the resume lookup, before any write): Sessions with `created_at > now() - 60 s`, unexpired Sessions, `pg_database_size(current_database())`. Order: creation rate 429 `RATE_LIMITED` (`session_creation_rate`, windowSeconds 60, Retry-After = seconds until the creation at position `count - limit` (oldest first) leaves the window, min 1), active cap 503 `CAPACITY` (`active_sessions`, windowSeconds 0), storage guard 503 `CAPACITY` (`storage`, `limit` in MB, windowSeconds 0); 503s use RETRY_AFTER_SECONDS. All `scope: 'global'`, `store: 'database'`. Rejections log `limiter.reject session.create` with the limit name and store only.
  - `RequestWindow` and `requestWindowMiddleware` (`src/http/request-window.ts`): sliding 60 s log on `performance.now()`, at most `REQUEST_WINDOW_PER_MINUTE` admissions, rejected requests not recorded. One global window per process (trust proxy off, D-19). Provided as `REQUEST_WINDOW` by `RequestWindowModule.forRoot()` (AppModule), so each app instance (simulated restart) starts empty and tests can override it with a manual clock. `configureApp` registers it after CORS, the request logger and helmet, before the body parser; `/health` and `/health/*` are exempt; preflights end in CORS first. 429 envelope written directly (`store: 'memory'`, `windowSeconds: 60`, Retry-After).
  - `createTestConfig` now raises SESSION_CREATE_PER_MINUTE, MAX_ACTIVE_SESSIONS and REQUEST_WINDOW_PER_MINUTE (`TEST_LIMIT_DEFAULTS` in `test/helpers/test-config.ts`), so Property 31 and the other suites need no per-test override; limit tests set them back via overrides. The e2e journey runs with production defaults and passes.
  - Tests: unit `src/http/request-window.test.ts`; integration `test/integration/session-creation-limits.int.test.ts` (rate 429 with metadata and Retry-After from database time, nothing written, resume 200, aged creation admits again; active cap 503, resume at capacity, expiry frees a place; storage guard with `DB_SIZE_GUARD_MB=1` gives 503 and still serves resume and `GET /session`; request window 429 then recovery with a manual clock, `POST /sessions` blocked before any DB work, health exempt; CORS headers on every rejection; restart resets only the window while the creation budget persists). `docs/deployment.md` has the Req 38.19 table and the restart exposure.

- 3.8 done (2026-11-21). `GeminiBudget` and `GeminiBudgetModule` (`src/gemini/gemini-budget.ts`, imported by AppModule; the Phase 4 gateway imports the module).
  - `tryConsume(): Promise<GeminiAdmission>`: the single conditional upsert of design 3.7.5 on `gemini_quota` (day key `to_char(now() AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD')`, minute key `to_char(date_trunc('minute', now() AT TIME ZONE 'UTC'), 'YYYY-MM-DD"T"HH24:MI')`, caps GEMINI_MAX_PER_DAY and GEMINI_MAX_PER_MINUTE). Admitted: `{ admitted: true, dayKey, minuteKey, dayCount, minuteCount }` (counts after this call). Zero rows: `{ admitted: false, reason: 'RATE_LIMIT' }` (frozen `GEMINI_RATE_LIMITED`), logged as `limiter.reject gemini` with `limit: gemini_budget, store: database`. No refund method exists. Not retried (it is a write). A database error propagates; Phase 4 must treat it as a Gemini failure (fallback, reason to decide: see decision 2 below).
  - Tests: unit `src/gemini/gemini-budget.test.ts` (row mapping, RATE_LIMIT as a value, caps passed to the statement); integration `test/integration/gemini-budget.int.test.ts` (per-minute cap with database keys, per-day cap in a new minute, minute rollover, Pacific day rollover with the old row untouched, 20 concurrent calls admit exactly 5 on a fresh day, two instances racing the day cap admit exactly the remainder, a restarted instance continues from the stored counts). Rows for a past minute or day are written with keys computed in SQL from `now() - interval`; tests that count to a cap first wait (process sleep, at most about 10 s) until the database minute has 10 s left, so a real minute boundary cannot fall inside the test.

- 3.9 done (2026-11-21). Property 25 passes (100 runs, about 25 s) in `test/integration/counters-restart.property.int.test.ts`; no code bug found. Each run draws small limits (Gemini per minute 1 to 3 and per day up to 3 more, creations 1 to 3 per minute, executions 2 to 12, request window 2 to 8) and 4 to 14 commands: concurrent `GeminiBudget.tryConsume` (1 to 5), concurrent `POST /sessions` with new tokens (1 to 4), resume and `GET /session` (both counted by the window), `/health/live` (exempt), concurrent `ExecutionQuotaService.reserve` of one size (1 to 4 at once, then `recordExecution` u times and `settle`), and database-time moves (creations aged past 60 s, quota window ended, Gemini row moved to a past minute or day with keys computed in SQL), plus restarts (close the app, boot a fresh `createTestApp` with the same config on the same database). The model predicts exact counts: window admissions `min(k, free)`, creations `min(window-admitted, budget left)`, Gemini `min(k, minute left, day left)`, reservations `min(k, floor(left / amount))`; responses are classified by `limit.store` (`memory` vs `database`). After every command the database counters (read with independent SQL and `now()`) equal the model; only the window resets on restart. Non-vacuity counters require at least one restart, one rejection of each database limit, and one full window emptied by a restart. The quota Session is created through `SessionService.createOrResume` (not counted by the window) and aged out of the creation window. Each run starts with 15 s left in the database minute.

- 3.10 done (2026-11-21). Activity throttle, opportunistic cleanup, Examination retention.
  - `SessionService.touch()` is now called by exactly these endpoints after success: admit, `POST /examinations`, continue, autopsy, treatment, reset, verify-cure (was already so; verified and tested). It now returns whether it wrote and never throws: a failed activity write is logged (`session activity update failed`, error name only) instead of turning a successful action into 500.
  - `CleanupService` (`src/session/cleanup.service.ts`, SessionModule): `maybeRun()` (fire and forget, chained on `inFlight`), `idle()` (settles after every started run; tests and `onModuleDestroy` await it), `runOnce()` returns `not_due | done {sessions, leases, geminiRows} | failed` and never rejects. Claim: `UPDATE maintenance_state SET lease_until = now() + 60 s WHERE key = 'cleanup' AND next_run_at <= now() AND lease_until <= now()`. Work: one batch of `CLEANUP_BATCH` expired Sessions (`FOR UPDATE SKIP LOCKED` CTE, predicate re-checked in the DELETE), leases expired over 1 hour ago, `gemini_quota` rows with `day_key` before Pacific today minus 3 days. Success: `next_run_at = now() + CLEANUP_INTERVAL_MS`, claim ended; failure: `now() + 5 minutes`, claim ended, logged. Statements are single writes, not retried. Triggered by `SessionService.createOrResume` only when `created` is true, after the transaction.
  - Retention: `ExaminationRetentionService.prune(sessionId, patientId, finishedExaminationId)` (`src/examination/examination-retention.service.ts`), called by the orchestrator after `start` and `continue` finish (not after idempotent repeats or 503 withdrawals). One statement: rank the Patient's Examinations (RUNNING and the just-finished one first, then `started_at DESC, id DESC`), delete rank > 10 with `status <> 'RUNNING'`, add the deleted count to `patient.deleted_history_count`. Failure is logged and returns 0.
  - Migration `0002_retention_count` (additive): `patient.deleted_history_count integer NOT NULL DEFAULT 0`. Contracts: `PatientView.deletedHistoryCount` (optional, so a Frontend works against an older Backend during a deploy); the Backend always sends it, so `GET /patients/:id`, admit, `GET /patients` and `SessionView` carry it. The Frontend parses it but shows nothing yet (no history UI in P0).
  - Test helper: `useTestDatabase` now calls `parkCleanup` (moves `next_run_at` one day ahead) after migrating, because the first Session of a fresh database would otherwise start a background cleanup that deletes the expired rows other suites insert on purpose. Cleanup tests make it due with `next_run_at = now()`.
  - Tests: `test/integration/cleanup-retention.int.test.ts` (11): meaningful endpoints extend expiry to now + 24 h and reads/resume/health do not; throttle writes at most once per 5 minutes; expired Sessions deleted 2, 2, 1, 0 with batch 2 including every dependent row of one with an Examination, active and just-about-to-expire ones kept; not due and open-claim give `not_due`, an expired claim does not block; 8 concurrent `runOnce` over two Prisma clients give exactly 1 run; old leases and gemini rows only; a trigger that raises on DELETE gives `failed`, a 5 minute backoff, an ended claim, and `maybeRun` does not throw; a new Session (201) starts the run, a resume (200) does not; 11 Examinations keep exactly 10 with `deletedHistoryCount` 1 and the oldest one's TestCases, findings, Autopsy, Verify Cure attempt and its evidence results gone (404 on read); a RUNNING row and the just-finished oldest row survive a prune of 12 terminal rows (3 deleted). `health.int.test.ts` now expects `migrationHead` `0002_retention_count`.

## Decisions to review (task 3.10)

1. `deletedHistoryCount` is on PatientView (optional), not on the list endpoint as design 5.4 says: `GET /patients/:patientId/examinations` returns a bare `ExaminationSummary[]`, and wrapping it in an object would be a breaking contract change. Design 5.4 should say "returned in PatientView".
2. The count is stored on `patient` (new column), not `treatment_state`, because it is history, not treatment state; reset does not change it.
3. Ranking for retention puts RUNNING rows and the just-finished Examination first, so a continued old BASELINE_FAILED Examination (which keeps its old `started_at`) is never pruned by its own completion. Otherwise ordered by `started_at`.
4. Retention runs after the run, outside its transaction, and a failure is only logged (the next Examination prunes again). It is awaited, so the response and the next PatientView already show the new count.
5. `touch()` failures no longer fail the request (logged, returns false). Before, a failed activity write after a successful treatment or Examination answered 500.
6. The claim condition is `lease_until <= now()` (design 3.4), not `<`.
7. Continue is not in the throttle test (it needs a BASELINE_FAILED Examination); it calls `touch` the same way as start.

## Decisions to review (task 3.9)

1. "A rejected Gemini admission produces the RATE_LIMIT fallback with no provider call" is checked as `{ admitted: false, reason: 'RATE_LIMIT' }` from GeminiBudget only, since no gateway exists yet. Extend Property 25 in 4.6/4.7 with the fake gateway: count its calls and require zero after a rejection.
2. Runs use 100 (the default) although concurrency would allow fewer; the file takes about 25 s.
3. Concurrent reservations in one batch use one size, so the admitted count is exact; mixed sizes would only give bounds.
4. The shared fast-check reporter (`scripts/test/fast-check-setup.cjs`) was changed in this commit to print the failing assertion and keep it as `cause` (see Open follow-ups, Property 23). Every property test in the repo uses it.

## Decisions to review (task 3.8)

1. GeminiBudget lives in its own module (`src/gemini/`) and is wired into AppModule now, although nothing calls it until Phase 4 (same choice as LeaseModule in 3.1).
2. A database error in `tryConsume()` is thrown, not mapped to RATE_LIMIT. Phase 4 must still make no provider call and pick the fallback reason (suggestion: `RATE_LIMIT`, since the budget could not be confirmed; `PROVIDER_ERROR` would be misleading because no provider was called). Needs a choice before 4.6.
3. The admission result carries the keys and counts after the call (useful for tests and logs); the caller needs only `admitted`.
4. The design's fixed minute window can admit up to 2x the per-minute cap across a minute boundary; kept as designed (design 3.7.5 accepts it, a provider 429 then becomes a RATE_LIMIT fallback).

## Decisions to review (task 3.7)

1. The request window is one window per process for all clients (no per-IP key; trust proxy stays off, D-19). One busy visitor can therefore 429 everyone for up to a minute; the database-backed limits remain the real protection.
2. The window is a sliding log (not a fixed minute bucket), and rejected requests are not recorded, so a client that keeps retrying does not extend its own lockout.
3. Limit order is rate (429), then active cap (503), then storage (503); a request that breaks several limits reports the rate limit.
4. Active cap rejects when unexpired Sessions `>= MAX_ACTIVE_SESSIONS`; the storage guard rejects when the size is strictly above `DB_SIZE_GUARD_MB` x 1 MiB. `limit` for `storage` is in MB.
5. The 429 for the request window is written by the Express middleware (not the Nest filter), with the same envelope, request id and Retry-After. It runs before the body parser, so a blocked request is never parsed.
6. Test defaults for the three limits are raised globally in `createTestConfig` instead of per test.

## Decisions to review (task 3.6)

1. CONTINUE reserves 10, not 11, because it runs no baseline. The task text names only the Examination start (`1 + MAX_CASES`).
2. A job-slot 503 refunds the baseline execution too, since the withdrawn Examination leaves no row and no result (user instruction "a 503 job-slot rejection refunds everything").
3. An execution counts when the executor call starts (also when an abort later discards its result), so an aborted run never under-counts.
4. The refund applies only to the window it was reserved from. A reservation that straddles a window reset gives nothing back to the new window.
5. The 429 message is "The execution quota of this session is used up. Try again after the quota window resets." `windowSeconds` is the fixed 24 h (no env variable; design 3.2.3 lists none).
6. Autopsy reserves nothing (design 3.11: no request is executed).

## Decisions to review (Property 23 stabilization)

1. A keepAlive renewal that the database refuses because the test process ran late is now accepted (the lease really had expired by `now()`) instead of failing the run. The survival claim is kept by the non-vacuity counter, not by every keepAlive step.
2. TTL stays 200 ms (a longer TTL would double the runtime of the `advance` steps). The 100 ms slack is a real-time margin only for the counter, not for any assertion.
3. The migrate retry policy is duplicated in TypeScript (`MIGRATE_RETRY`, `isMigrateConnectionError`) instead of importing the `.mjs` script into Jest.

## Decisions to review (task 3.4)

1. The JOB lease is acquired after generation and before the TestCases are persisted (design 3.11 order). A job-slot rejection on START deletes the new Examination row and its baseline result, so a retry with the same clientRequestId starts fresh; on CONTINUE the row goes back to BASELINE_FAILED. Alternative: mark it INTERRUPTED, but then a same-clientRequestId retry would return that row instead of running.
2. `limit.windowSeconds` is 0 for the slot limits (they have no time window).
3. Abort reasons `time_limit`, `job_time_limit`, `lease_lost`, `lease_expired`, `internal_error`. The Frontend already shows a generic sentence for the non-`internal_error` INTERRUPTED reasons.
4. Database writes are not raced against the signal; only the executor and generator awaits are. A hung DB write is bounded by the transaction timeout (15 s) and FINALIZE_GRACE_MS only applies to finalization. This keeps executed and not-executed counts exact.
5. The next renewal is scheduled after the previous one succeeds, so "a renewal still in flight at the next tick" cannot happen; the renewal timeout (10 s, below the 30 s interval) covers a hang.
6. Orphan interruption on GET is a conditional write before the read, run only when the row is RUNNING. Treatment and reset only check for a live lease and do not write.
7. A finalization that misses the grace period leaves the row RUNNING; the lease is released right after, so the next read marks it INTERRUPTED (`lease_expired`), not ABORTED_TIMEOUT.

## Decisions to review (task 3.1)

1. Startup reclaim runs in the background instead of being awaited in `onApplicationBootstrap`, so Nest finishes startup even when Neon is still waking (task text: never block startup).
2. `markWrite()` is called right after the advisory lock, so a connection error during the DELETE or INSERT is not retried, even though the transaction would have rolled back. Stricter than needed, matches the "retry only before writes" rule literally.
3. `LeaseModule` is imported by AppModule now (needed for the startup reclaim), while the orchestrator wiring waits for 3.4.
4. The owner token is a plain field of `LeaseHandle`; callers must not log the handle. 3.4 should log only `id` and `kind`.

## Decisions to review (task 1.20 code)

1. Zod `jitless` is set for every consumer of `@sanitarium/contracts`, the Backend too (no environment detection). Parse results are the same; the Backend loses only Zod's compiled fast path, which is not measurable at our payload sizes.
2. Delivery is meta plus header: the meta holds the per-page script hashes and the API origin, the header only adds `frame-ancestors` and repeats the restrictive directives. Moving everything into the header would need the hashes in render.yaml after every build.
3. `style-src 'unsafe-inline'` stays (steering security.md): Emotion and MUI inject style tags at runtime.
4. The e2e static server does not send the render.yaml header (only the meta applies there); the export gate server does send it.

## Decisions to review (task 2.33)

1. Local switch `DATABASE_DRIVER=pg` (non-production only, validated in the env schema) instead of a Neon WebSocket proxy container: the Neon adapter cannot reach plain PostgreSQL. The `pg` adapter uses the same pool max (5). It is loaded by dynamic import and remains a devDependency; Render installs devDependencies (`--prod=false`) but never sets the variable.
2. The baseline check is "2xx and Examination COMPLETED" because Ledger's Expected_Baseline is 201. The post-treatment Examination check reads the `POST /examinations` response (status COMPLETED, baseline 2xx, `meta.treatmentState` TREATED), so it cannot pass on the old rows.
3. Verify Cure "after" replay is asserted as any 4xx without flatline (the treated status differs per Patient), and every assertion row must be PASS.
4. The journey builds the frontend into the shared `apps/frontend/out`; run `pnpm --filter frontend build:local` or the export gate again before relying on `out/` for anything else.
5. The CI e2e job is separate from `checks` (runs in parallel) and builds its own backend and frontend.

## Decisions to review (task 2.30)

1. RECOVERED also requires that the Treatment_State is unchanged since the PASS (same version and reset epoch), and only attempts of the current Examination's findings count. With no recorded flatline, a latest PASS is enough.
2. The "RESET, NO NEW TELEMETRY" line now also requires no Verify Cure attempt at the current reset epoch (an attempt after a reset is new telemetry).
3. Verify Cure is offered only for the primary finding; the NOT_COVERED answer is still handled and shown. Non-primary findings other than VALID_REJECTION show "The recommended treatment does not resolve this finding." (valid rejections get no line and no Autopsy button).
4. Apply/Reset timeouts show "repeating is safe" instead of re-reading the Patient first (design 4.3.2 says re-read state first); both writes are idempotent.
5. After Verify Cure the Patient's Treatment_State in the store is refreshed from the attempt's snapshot (keeping title and resolves text); no extra `GET /patients/:id`.
6. A failed `GET /findings/:id` history load shows nothing (panels stay usable).
7. Evidence mode labels use the attempt's recorded `executionModes`, not each result's `meta.executionMode` (they are equal in P0).
8. The Autopsy interpretation block heading is "AI INTERPRETATION" for an AI report and "INTERPRETATION (DETERMINISTIC FALLBACK, NO AI USED)" for a fallback report.

## Decisions to review (task 2.27)

1. Class chip texts: "VALID REJECTION", "UNHANDLED SERVER ERROR OBSERVED", "IMPROPER VALIDATION", "SUSPICIOUS ACCEPTANCE", "POTENTIAL SECURITY ISSUE"; glyph icons (✓ ✕ ! ? ▲, `aria-hidden`) because no icon package is installed. Chip text is 14 px so crimson stays within the contrast rule.
2. A MIXED test set shows the badge "AI GENERATED + DETERMINISTIC FALLBACK"; each row still shows its own TestCase source.
3. A "Continue Examination" button appears for BASELINE_FAILED (Req 7.3), although the task text does not list it; without it that state is a dead end.
4. The telemetry line treats a flatline as stale once the current treatment version is newer than the result's `treatmentVersion` (design 4.3.4 "treatment is not newer"), and shows "RESET, NO NEW TELEMETRY" when the Patient's reset epoch is above the Examination's.
5. Abort reasons are shown as fixed sentences (`internal_error` has its own; others are generic), never the raw value.
6. Results become stacked cards below the md breakpoint (900 px), not only below 600 px, because eight columns do not fit between 600 and 900 px without horizontal scroll.
7. While the request is in flight every stage shows PENDING ("In progress"); there is no per-stage progress to report from one synchronous request.
8. On a 105 s timeout the panel says the Examination may still be running and to reload; the same-clientRequestId re-send is task 3.14.

## Decisions to review (task 2.23)

1. `notCovered` lists the other findings of the same Examination with `isPrimary = false` and a class other than VALID_REJECTION, ordered by TestCase ordinal (a valid rejection is not a weakness to cover).
2. The replay ExecutionResult carries `test_case_id` of the replayed TestCase (`examination_id` null); the baseline result has neither. Examination views read results by `examination_id`, so neither appears there.
3. Assertion texts are recorded facts only (statuses, error code, detail field names, counts of body assertions, treatment versions), cut at 300 bytes; the payload never appears.
4. A6 compares only `treatmentVersion` (every apply or reset bumps it).
5. NOT_COVERED explanation: "This finding is not the single weakness the treatment resolves. Verify Cure does not replay its payload as a cure check: NOT COVERED BY THIS TREATMENT."
6. Verify Cure takes no row lock and does not check for a RUNNING Examination; A6 catches a treatment change between the two requests.
7. A Patient without a seed key gets 400 `NOT_APPLICABLE` (as Autopsy); unreachable in P0, untested.

## Decisions to review (task 2.22)

1. "Round-trip" covers values the contract schema produced (`Schema.parse` output). Zod drops an own `__proto__` key, so such a key is not part of a valid value; the generators may emit one and the original is the parsed copy. Exact storage of a raw `__proto__` payload key for replay stays with Property 9 (2.26).
2. JSON numbers exclude -0 (JSON has no negative zero); ExecutionResult `id` and `createdAt` come from the inserted row, all other fields from the generated draft.
3. Fix location: the contracts schemas (the validation boundary), not the mappers. Finding and VerificationAttempt text fields were not changed (deterministic content).

## Decisions to review (task 2.21)

1. The fallback reason of the P0 report is `NOT_CONFIGURED` (no Gemini gateway yet), stored in the report and the `fallback_reason` column.
2. `GET /findings/:id` returns `verifications: []` until Verify Cure (2.23) maps stored attempts into `VerificationView`.
3. Primary findings use the seed template's root cause and remediation for every class (design 3.7.6), including the Profile S1 path (known role echoed), whose template text describes the crash.
4. A non-primary finding with source context shows the seed's `before` code next to the framework suggestion (`isExactPatch: false`).
5. Evidence lines: deterministic observation, Classifier justification, observed vs expected status, the first line of the synthetic stack (flatline only) and, for the primary finding, the template's evidence hint. The Original_Payload is never included.
6. The source context comes from the seed registry, not the Patient row's copy (they are equal for seed version 1).
7. A Patient with no seed key (P1 external) gets 400 `NOT_APPLICABLE`; unreachable in P0, untested.

## Decisions to review (tasks 2.17 to 2.20)

1. "Examination in progress" is any RUNNING row of the Patient (design 3.8 says "with unexpired lease"; leases arrive in Phase 3). Until orphan interruption exists, a RUNNING row left by a crash blocks treatment and reset for that Patient.
2. Reset of a VULNERABLE Patient while an Examination runs answers 409, not `alreadyInitial` (design 3.8 runs the in-progress check before the no-op check; Req 19.8 has no exception).
3. The ResetEvent retention (50) uses the contracts default `DEFAULT_LIMITS.resetEventsRetainedPerPatient`; no env variable was added (design 3.2.3 lists none).
4. Prune order is `created_at DESC, id DESC`, so two events in the same millisecond keep a stable order.
5. The non-Demo_Lab rejection (Req 17.10) is 400 `NOT_APPLICABLE` (design 4.1 row 14) and applies to reset too. It is unreachable in P0 and has no test.
6. Property 11 uses 30 runs (each races up to 6 row-locking transactions); its oracle requires one ordering that explains every response (`already` flag and returned state) and the final row, which is stronger than the final row alone.
7. Session activity is touched only after a successful apply or reset (a 404 or 409 is not activity), as Admission does.

## Decisions to review (task 2.16)

1. Contracts `ExaminationView.generation` and `.baseline` are now optional: `generation` is absent before generation ran (RUNNING snapshot, BASELINE_FAILED), `baseline` only in a RUNNING snapshot taken before the baseline row exists.
2. An unexpected error during the pipeline marks the Examination INTERRUPTED (`abort_reason = internal_error`, not-executed count kept) and returns 200 with that view instead of 500.
3. Continue reuses the same Examination row: BASELINE_FAILED goes back to RUNNING (finishedAt cleared), the stored baseline stays, then generation and execution run. Continue on RUNNING gives 409 `EXAMINATION_IN_PROGRESS`; on any other terminal status 409 `NOT_BASELINE_FAILED`.
4. The RUNNING insert and the continue transition lock the Patient's `treatment_state` row (`FOR UPDATE`), the same lock Apply Treatment and Reset will take (design 3.8).
5. A unique violation on insert whose clientRequestId row cannot be found is reported as 409 `EXAMINATION_IN_PROGRESS` (the running-per-Patient index fired).
6. `POST /examinations` and continue call `SessionService.touch` after the run (Req 3.5 activity).
7. Deterministic observation text: "The {category} test received status {status}; expected {a client error (4xx) | no server error (below 500)}." plus " A simulated fault (flatline) was recorded." when flatline.
8. `GENERIC_MESSAGES` also gained `TREATMENT_NOT_APPLICABLE` ahead of the treatment task.

## Decisions to review (tasks 2.6 to 2.15)

1. Classifier rule S1 reads the TestCase payload. "Body echoes a privileged key" means some object in the parsed body has a privileged key that the payload sent, with an equal value. Without the payload, every Profile 2xx would match, because the success body always contains the default `role: "viewer"`. Req 14.2 names only the expected outcome and the ExecutionResult; the payload is TestCase evidence, not AI text. A truncated or non-JSON body gives no S1 evidence.
2. C3 and C4 apply to any status below 400 (design: 2xx or 3xx), so the table is total over 100 to 599. The Demo_Lab never returns 1xx.
3. S2 checks the response body only, not the stack trace.
4. `acceptAiTests` takes `examinationId` as a third argument (design: `raw, seed`) to build ids: AI items `uuidV5("<examinationId>:AI:<raw index>")`, fallback items `uuidV5("<examinationId>:<category>")`, fixed project namespace in `uuid-v5.ts`.
5. Coverage top-up: when the fallback is used and the missing categories do not fit under 10, later AI items of categories that appear more than once are dropped (reason `dropped_for_coverage`). Design 3.7.3 only says "top up"; without this, Property 1 ("covers all nine categories whenever the fallback is used") fails for, say, 9 AI items over 6 categories.
6. Zero accepted items gives the full fallback with `INVALID_OUTPUT`. A MIXED or AI_GENERATED set has `fallbackReason: null`.
7. Item limits: discard `ordinal` is the 0-based raw index; a `payloadJson` over 4096 characters is `payload_too_large`; object keys count toward the 2048-character string limit; depth counts the top-level object as 1 (max 5); non-finite numbers (`1e999`) are discarded; `RawTestItem.name` requires at least 1 character (TestCase needs a name).
8. AI payloads keep an own `__proto__` key as an ordinary key (exact replay, Property 9 later). See the 2.16 note above.
9. The fallback name `{field}` is derived from the payload and the baseline (first missing baseline key for MISSING_REQUIRED, else the first new or changed key), so the seeds needed no new field.
10. `TestGenerator.generate` takes `{ seed, examinationId }` only; signal and remaining budget come with the Gemini gateway (4.6, 4.7).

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
8. Admit is client state only (task text). Resolved in 2.27: Admit now also calls `POST /patients/:id/admit` (Req 3.5).
9. `?patient=` is restored only if it is one of the Session's three Patients; any other value is removed from the address bar.
10. Under reduced motion the three Awakening messages are shown together as a static list; otherwise one message changes every 4 s.
11. Offline (`navigator.onLine === false`) uses the 8 s capped delay at once.

## Working agreement (2026-11-20)

- Commit and push after a group of tasks, not after each task.
- Short reports: results, decisions needed, lessons.
- Several tasks per turn run one after another (parallel sub-agent runs failed).
- Every task report ends with "What we learned"; those lessons go into `docs/learning-log.md`.

## Next

Next task: 3.14 (Frontend interruption, polling and capacity handling). Then 3.15 (Property 35).

- 3.13 done (2026-11-21). Property 32 passes (100 runs, about 5 s) in `test/integration/stored-limits.property.int.test.ts`. Parts: (1) `truncateUtf8` equals a Buffer oracle (cut at the byte limit, back off over continuation bytes) for texts around body 8192, stack 4096, justification 300, observation 600 (ASCII to the limit plus a multi-byte tail, runs of 2/3/4-byte characters, short random text), and the stored columns read back unchanged; (2) `deterministicAutopsy` from those values plus a random source context stays within 16 KB serialized and each field within its byte limit, and round-trips through `autopsy_report`; (3) N = 1 to 14 Examinations, each followed by `ExaminationRetentionService.prune`: one deletion per Examination after the tenth, newest 10 kept, `deleted_history_count` = N - 10, the oldest one's TestCase, results, Finding, Autopsy and Verify Cure attempt (with evidence) deleted exactly when N > 10. Prompt inputs are not covered (prompt builder is Phase 4; add them to this property in 4.x).
  - Bug found and fixed: `deterministicAutopsy` clipped fields by UTF-8 bytes, but the 16 KB limit is on the JSON text; inputs full of escaped characters (quotes, newlines, control characters, for example a 4000-character source context of `"` and U+0001) made `AutopsyReport.parse` throw. Now, when the byte-clipped report would exceed 16 KB, all fields are clipped by their JSON-escaped size (`clipEscaped`), which bounds the report at about 8.4 KB. Normal reports are unchanged. Not reachable with the P0 seeds; reachable with P1 user-supplied source context. The counterexample is pinned as an `examples` entry.

- 3.12 done (2026-11-21). Property 22 passes (100 runs, about 10 s) in `test/integration/cleanup.property.int.test.ts`; no code bug found. Each run: up to 8 Sessions from `SessionService.createOrResume`, expiry set in SQL to `now()` plus -3600..0 s or 30..3600 s, optional history (Examination, TestCase, result, Finding, AutopsyReport, VerificationAttempt with an evidence result, ResetEvent), batch 1 to 5, then 1 to 4 `runOnce` claims on two Prisma clients raced against `expires_at = now() + 1 h` extensions (0 to 25 ms delay). Checks: one `done`, the rest `not_due`, a later claim `not_due`; `done.sessions` equals the Sessions gone; at most the batch; never an active Session or one whose extension updated a row; fewer than the batch only when every untouched expired Session is gone; zero orphan rows in the nine Session-owned tables and unchanged counts for survivors. Non-vacuity: a full batch with more candidates, extension won and lost, concurrent claims, history rows. Kept 100 runs (the steering allows fewer for concurrency, not needed here).

- 3.11 done (2026-11-21). Property 21 passes (100 runs, about 6 s) in `test/integration/session-activity.property.int.test.ts`; no code bug found. Random steps: Admission (meaningful), GET /session, GET /patients, POST /sessions resume, /health/live, and database-time moves (Session `created_at`, `last_activity_at`, `expires_at` shifted back in SQL by multiples of 70 s, so model values stay at least 20 s from the 300 s throttle and from expiry). Oracle: active exactly when the model's expiry is ahead (row `expires_at > now()`, 200 vs 401); a write happens exactly when active and the last write is more than 300 s old, then `last_activity_at` lies in a database-clock bracket and `expires_at - last_activity_at` is exactly 24 h, and the gap to the previous write is over 300 s; every other step leaves both columns bit-identical; an expired token on `POST /sessions` gets a new Session (201). Non-vacuity counters: writes, throttled, expired Admission, expired reads, recreations.

- 3.3 done (2026-11-21): Property 24 passes in `test/integration/lease-ownership.property.int.test.ts` (50 runs, about 25 s with setup; no bug found). Three LeaseService instances, each on its own Prisma client and pool, race rounds of acquire, renew, release (owner, forged token, another lease's token, former owner), reclaim and live counts via Promise.all; seeded expired rows use `now() - 5 s`. The oracle: grants per kind lie between min(acquires, free slots) and min(acquires, free slots + owner releases in the round), and the table equals the model after each round. Not covered yet: the clause "after any Examination outcome the lease is released by its owner" needs the orchestrator from 3.4; add it to this property (or the 3.4 drills) then.

- 3.2 done (2026-11-21): Property 23 passes in `test/integration/lease-reclaim.property.int.test.ts` (40 runs, 200 ms TTL, about 27 s; no bug found).
- Property 9 counterexample fixed (2026-11-21, seed -393839682, `{"":{"__proto__":null}}`): Prisma's Json input serializer threw a TypeError on an own `__proto__: null`, so `createMany` failed before `exactPayloadStatement` ran (in the orchestrator, an AI payload like that would have made the Examination INTERRUPTED). `testCaseData` now stores a `{}` placeholder; the payload reaches the database only through `exactPayloadStatement`, which must always follow in the same transaction. The read path keeps the key. Property 8 now uses the same two-step write path. Unit and integration suites green.

Remaining in Phase 2:

- 2.32 Kiro custom agents (`security-review`, `qa-journey`). Writing Kiro agent files always prompts the user for approval, so run it with the user present.
- After the next push: confirm the new CI `e2e` job is green on GitHub, and run the 1.20 CSP checks (Phase 1 status, "1.20 code done").
- 2.34 Deploy and run the deployed journey; needs the user (Render dashboard, env vars, deployed URLs).
- 2.35 Checkpoint, Phase 2 gate.

Still open in Phase 1: 1.20 to 1.22 (Render deployment of both services, cold start, Phase 1 gate). They need the user: Render dashboard and Static Site setup, env vars (`NEXT_PUBLIC_API_BASE_URL`, `FRONTEND_ORIGIN`), and checking the deployed URLs.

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

- Resolved 2026-11-21: the Property 23 flake (seed -1381118329, path 34:2:10:14, plus one P1001 in its migrate setup). Cause: the test, not the lease code. Every Property 23 assertion is bracketed by database clock reads except the old `keepAlive` step, which assumed that `sleep(80)` plus the renew round trip finishes within about 60 ms of slack before the lease expired; under 15 Jest workers on one Docker PostgreSQL that real-time assumption broke, the lease expired by database time, and `expect(renewed).not.toBeNull()` failed (correct lease behavior, wrong oracle). FC_SEED replay is not available through a pnpm script, so this was reasoned from the counterexample and the code. Fix: keepAlive brackets every renewal like the `renew` step (expiry before the bracket must be refused, after it must be extended), waits at most until 100 ms before the current expiry, loops until a `SELECT now(), EXISTS(...)` probe shows database time past the original expiry, and a counter requires at least one keepAlive that outlived its TTL across the 40 runs (no vacuous pass). The P1001: `migrateDeploy` in `test/helpers/test-database.ts` now retries like the production `scripts/migrate-retry.mjs` (5 attempts, 3 s, connection-class output only). Two full `pnpm test:integration:local` runs green after the fix.

- Resolved 2026-11-21: the second Property 23 flake (seeds 382548950 and 339606654, shrunk to `acquire, advance ~137 ms, renew, release`). Failing check: `expect(released).toBe(owned)` in the `release` step (expected false, got true). Cause: the oracle, not the lease code. A renew refused because the lease expired moved the handle to "lost", and the oracle assumed a lost handle releases nothing; but the expired row is not deleted until a reclaim, still carries that owner token, and `release` correctly deletes it. Under load a renew 137 ms after acquire landed after the 200 ms expiry, which made the path load-dependent (9542063 made it more frequent by accepting refused keepAlive renewals). Fix: `release` must return true exactly when the row still exists (model), a lost handle may only delete a row expired by database time, and the counterexample is pinned as an `examples` entry. Product unchanged: `now()` in acquire is the transaction start, but every bracket read happens before the transaction begins, so it cannot fall before t0; a lease shortened by a lock wait of milliseconds is harmless at TTL 120 s. 5 of 5 full `pnpm test:integration:local` runs green after the fix (5 of 5 also passed before it, so the failure did not reproduce without the pinned case).
- Read the Gemini free-tier RPM and RPD for `gemini-2.5-flash` in Google AI Studio (gate V-4).
- Check whether `gemini-2.5-flash` is still a current model.
- The design should state that Gemini limits apply per project.
- Social Blitz and Blog bonus prizes are optional; posts must go out before Dec 4.
- Phase 4 needs the V-4 fetch check of Gemini docs before task 4.1.
- UX: make it clearer that Apply Treatment appears after the primary finding's Autopsy, and that Reset keeps history.

## User preferences

- Concise answers. Explain new tools simply.
- The user wants to keep learning: after each step, explain briefly what was done and why (one or two plain sentences on the concept).
- Log every "what was done and why" lesson in `docs/learning-log.md` (append under the current date).
- The user does the Render, Neon and GitHub console clicks.
- Agents cannot write `.kiro/settings/`; the user must.
- Never print secrets.
