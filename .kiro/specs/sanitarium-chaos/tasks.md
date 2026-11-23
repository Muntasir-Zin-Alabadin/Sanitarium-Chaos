# Implementation Plan: Sanitarium Chaos

## Overview

Implementation language: TypeScript everywhere (design.md uses TypeScript, so no language question applies). Stack: pnpm workspaces monorepo (`packages/contracts`, `apps/backend` NestJS + Prisma 7, `apps/frontend` Next.js static export), Neon Postgres, Render Free, Gemini behind a deterministic fallback.

Ordering follows Req 36.5 and design section 13: Phase 0 spikes and gates, Phase 1 deployed walking skeleton, Phase 2 full Demo_Lab journey with deterministic fallbacks, Phase 3 limits/leases/restart safety, Phase 5 UI polish and accessibility, Phase 4 Gemini (order changed 2026-11-21, user-approved; task IDs unchanged), Phase 6 docs, Kiro evidence, demo video, submission. Phase 7 is optional P1 work that must not start until every P0 task and the submission checklist (6.11) are done (Req 36.3).

Conventions used in this file:

- `requirements.md` is the source of truth where it differs from `design.md` (amendments A-1 to A-14 are approved and applied; D-8 and D-18 are deferred to P1; D-10 is resolved: deadline 2026-12-04 2:00 PM PT, project 100% newly created).
- Correctness properties 1 to 38 are P0. Each is its own sub-task placed right after the implementation it validates. Because Req 32 (tests) is P0, property tests, integration tests and the Playwright journey are NOT marked optional. Only Phase 7 (P1) tasks carry the `*` optional marker (Properties 39 to 41 are P1).
- Amendment A-15 (requirements.md Appendix B item 14, approved 2026-11-22) is applied in requirements.md and in design 4.3.1 and 4.3.3 to 4.3.10. Design section 6 adds Properties 42 to 45. User decision 2026-11-22: Properties 42 and 43 are APPROVED, so tasks 5.25 and 5.14 are required. Properties 44 and 45 are NOT ADOPTED; tasks 5.37 and 5.32 keep the `*` marker and are skipped, and their behavior is covered by example tests in the implementation tasks.
- All property tests use fast-check with `numRuns: 100` (concurrency-heavy properties may use a smaller `numRuns` as stated in design section 6), print the seed and counterexample on failure (Req 32.7), and carry the comment `Feature: sanitarium-chaos, Property N: <title>`.
- Integration tests use real PostgreSQL 16 in Docker (design 8.2), never Gemini (Req 32.6).
- Tasks marked "cut line: reduce first" are the Watcher, forensic whispers and elaborate animation (Req 36.9). If time is short they are reduced to static or simple versions first.
- Assumptions: the license is MIT (the user may change it); frontend and contracts tests use Jest like the backend; Zustand is the frontend store (design 4.3.1).

## Plan: Day-by-day schedule (a plan, not a requirement)

Hard rules of the plan: the deployed journey must work end to end with fallbacks and no Gemini by about D8 (2026-11-25). Submission packaging starts no later than D13 (2026-11-30). 2026-12-04 morning is reserved for final submission only.

Order changed 2026-11-21 (user-approved): Phase 5 runs before Phase 4.

Rescheduled 2026-11-22 for A-15 (user-agreed order of work): Phase 5 grows by tasks 5.13 to 5.37 and runs in six groups: (1) clarity layout 5.13 to 5.19; (2) static flatline mock 5.20 and 5.21, which records the mock in `docs/handoff.md` for later user review and does not block decay work; (3) Stage_Color_Sets, decay functions and decay rendering 5.22 to 5.29; (4) bedside EKG 5.30 to 5.33; (5) sound 5.34 to 5.37; (6) the re-scoped open tasks 5.8, 5.9, 5.10, 5.5, 5.6, 5.7, 5.11 and the gate 5.12. The D11 to D14 rows below now show this order. Phase 4 (Gemini) moves behind Phase 5 and has no full day left before packaging; if D14 slips, ask the user whether Phase 4 still fits or the release ships with the deterministic fallback (the journey never depends on Gemini, Req 36.6). Do not drop a P0 requirement without the user. Cut-line reductions (Req 36.9, design 4.3.10) are the first lever if Phase 5 runs late.

| Day | Date       | Phase and tasks                                                                                                       | Buffer or verification                                                                  |
| --- | ---------- | --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| D1  | 2026-11-18 | Phase 0: 0.1, 0.2, 0.5, 0.7, 0.8, 0.9, 0.10 (ask user)                                                                | Export gate result decides D-1                                                          |
| D2  | 2026-11-19 | Phase 0: 0.3, 0.4, 0.6, gate 0.11                                                                                     | Neon (V-6) and Render build (V-7) spikes                                                |
| D3  | 2026-11-20 | Phase 1: 1.1 to 1.10                                                                                                  |                                                                                         |
| D4  | 2026-11-21 | Phase 1: 1.11 to 1.22 (deploy, CORS, CSP, cold start)                                                                 | Render/Neon verification (V-5, V-7, V-8)                                                |
| D5  | 2026-11-22 | Phase 2: 2.1 to 2.15 (simulation, classifier, fallback, generator)                                                    |                                                                                         |
| D6  | 2026-11-23 | Phase 2: 2.16 to 2.22 (Examination, treatment, autopsy)                                                               |                                                                                         |
| D7  | 2026-11-24 | Phase 2: 2.23 to 2.31 (verify cure, journey UI)                                                                       |                                                                                         |
| D8  | 2026-11-25 | Phase 2: 2.32 to 2.35 (agents, Playwright, deployed journey, gate)                                                    | HARD RULE: deployed journey works with fallbacks                                        |
| D9  | 2026-11-26 | Phase 3: 3.1 to 3.9                                                                                                   |                                                                                         |
| D10 | 2026-11-27 | Phase 3: 3.10 to 3.20 (drills, V-2, V-3, security review 1)                                                           | Render long-request and load checks                                                     |
| D11 | 2026-11-28 | Phase 5 group 1: 5.13 to 5.19 (clarity layout); group 2: mock 5.20, handoff note 5.21                                 | Mock review is recorded for later; decay work does not wait                             |
| D12 | 2026-11-29 | Phase 5 group 3: 5.22 to 5.29 (color sets, decay); group 4: 5.30 to 5.33 (bedside EKG)                                |                                                                                         |
| D13 | 2026-11-30 | Phase 5 group 5: 5.34 to 5.37 (sound); group 6: 5.8, 5.9 (reduce first); Phase 6 packaging starts: 6.1, 6.2, 6.3, 6.5 | HARD RULE: packaging starts                                                             |
| D14 | 2026-12-01 | Phase 5 group 6: 5.10, 5.5, 5.6, 5.7, 5.11, gate 5.12; Phase 4: 4.1 to 4.15 (V-4 first) if time allows; 6.4, 6.6      | Drop or simplify cut-line items here if behind; ask the user about Phase 4 if D14 slips |
| D15 | 2026-12-02 | 6.7, 6.8, 6.9, record video 6.10                                                                                      | Video buffer                                                                            |
| D16 | 2026-12-03 | 6.10 re-record or upload, 6.11 final checklist, 6.12                                                                  | Final Render/Neon warm check. Do not wait for 2026-12-04                                |
| -   | 2026-12-04 | Morning only: press submit. Deadline 2:00 PM PT. No new work.                                                         |                                                                                         |

## Tasks

- [x] 0. Phase 0: Spikes and gates (D1 to D2)
  - [x] 0.1 Monorepo scaffold
    - Create `pnpm-workspace.yaml`, root `package.json`, `tsconfig.base.json`, ESLint and Prettier config, `.gitignore` (including `.env`), `.editorconfig`.
    - Create empty package shells `packages/contracts`, `apps/backend` (NestJS, Express platform), `apps/frontend` (Next.js App Router) with strict TypeScript and build scripts.
    - Export one constant from `packages/contracts` and import it in both apps to prove workspace wiring (no orphan package).
    - Add an `MIT` `LICENSE` (assumption, user may change), a stub `README.md`, and a placeholder `.env.example` with the variable names of design 3.2.3 (placeholders only).
    - _Requirements: 1.1, 1.2, 1.3_
    - _Design: 2.3_

  - [x] 0.2 Static export build gate (task 1 of design 3.1, gate V-1)
    - In `apps/frontend` build the minimal gate app: root layout with `AppRouterCacheProvider` and MUI `ThemeProvider` using the five theme colors, one Framer Motion `m.svg` path animation (`LazyMotion`), a client component reading `localStorage` only in `useEffect`, `useSearchParams` inside `Suspense`, and a `/help/` page.
    - Configure `output: 'export'`, `images.unoptimized`, `trailingSlash: true`, no `rewrites/redirects/headers`.
    - Set `NEXT_PUBLIC_API_BASE_URL=https://example.invalid`, run `pnpm --filter frontend build`, verify `out/index.html`, `out/help/index.html`, `out/404.html` exist and `out/index.html` contains `<style data-emotion`.
    - Serve `out/` locally with JavaScript enabled, confirm no hydration warnings and that theme and animation render. Record pinned Next.js, React, MUI, Emotion and Framer Motion versions in `docs/deployment.md`.
    - If the build fails, record the incompatible feature and reopen D-1 with the user before continuing.
    - _Requirements: 22.1, 22.3, 22.4, 22.5, 22.6, 22.7, 22.8, 27.1_
    - _Design: 3.1, gate V-1_

  - [x] 0.3 Neon and Prisma transaction spike (`scripts/verify-neon.ts`, gate V-6)
    - Pin Prisma 7.x, configure `prisma.config.ts` with `DATABASE_URL_UNPOOLED`, create a runtime client with `@prisma/adapter-neon` (`max: 5`, `connectionTimeoutMillis: 15000`) on the pooled URL.
    - Write `scripts/verify-neon.ts` that, against a real Neon pooled URL, proves: interactive `$transaction` with `maxWait: 10000`/`timeout: 15000`, `SELECT ... FOR UPDATE`, `pg_advisory_xact_lock`, `gen_random_uuid()`, prepared statement behavior, and records the PostgreSQL major version.
    - If it fails, switch to `@prisma/adapter-pg` and re-run; if both fail, document using the unpooled URL for write transactions. Record the result and date in `docs/deployment.md`.
    - _Requirements: 24.1, 24.2, 24.3, 24.4, 24.6, 4.4_
    - _Design: 3.3, gate V-6_

  - [x] 0.4 Render build and `migrate deploy` spike (gate V-7)
    - Add a minimal NestJS bootstrap with `/health/live` and a trivial first migration (to be replaced in 1.2), plus the `db:migrate:retry` script (5 attempts, 3 s backoff).
    - Create the Render Free Web Service using the build command of design 3.2.2 (`corepack enable && pnpm install --frozen-lockfile && ... && db:migrate:retry`), `NODE_VERSION=22`, health check path `/health/live`.
    - Verify: migrations applied in the build log, `DATABASE_URL_UNPOOLED` visible at build time, a deliberately failing migration on a throwaway branch fails the deploy while the live service keeps serving (failure drill). Record build time and memory behavior on 512 MB / 0.1 CPU.
    - _Requirements: 24.7, 34.2_
    - _Design: 3.2.2, 3.2.4, gates V-7, R-5_

  - [x] 0.5 CI workflow and secret scanning
    - Add a GitHub Actions workflow running install, lint, typecheck, unit tests and a `postgres:16` service container (jobs filled in as tests appear).
    - Add gitleaks in CI and as a pre-commit hook with rules for Gemini keys (`AIza` prefix), `user:password@` URLs, and 43-char base64url tokens except a designated test fixture file.
    - _Requirements: 1.5, 23.5_
    - _Design: 3.9, 8.5_

  - [x] 0.6 Static check scripts and lint rules
    - Add ESLint `react/no-danger: error` for the frontend, a rule or script that fails on `pg_advisory_lock(` and `pg_try_advisory_lock(` without `xact`, a CI check that fails if `axios` appears in `pnpm why axios` for `apps/backend` (P0), a `NEXT_PUBLIC_` name check (only `NEXT_PUBLIC_API_BASE_URL` allowed, no `KEY|SECRET|TOKEN|PASSWORD|DATABASE|URL_UNPOOLED`), and a UI string check that fails on the word "real" in Frontend strings.
    - Add a post-build check that `out/` contains no secret-looking strings.
    - Wire all checks into the CI workflow from 0.5.
    - _Requirements: 4.4, 11.8, 16.5, 22.3, 37.8_
    - _Design: 3.3, 8.1, 9_

  - [x] 0.7 Kiro hooks (3 hooks from design 8.6)
    - Create, through Kiro, and commit under `.kiro/hooks/`: (1) on save of `apps/backend/src/**/*.ts` run eslint and `jest --findRelatedTests`; (2) on save of `packages/contracts/**` run contracts tests and the frontend typecheck; (3) on change of `prisma/schema.prisma` run `prisma validate` and `prisma format --check`.
    - Keep a short note of each hook trigger and one concrete moment where it caught or confirmed something, for `docs/kiro-development.md` (6.6).
    - _Requirements: 33.3, 33.7_
    - _Design: 8.6_

  - [x] 0.8 Review steering docs against the design
    - Review the existing `.kiro/steering/` files (`product.md`, `tech.md`, `security.md`, `testing.md`, `ui-ux.md`) against design.md and requirements.md and fix contradictions (for example Execution_Mode wording, no-"real" rule, token handling, DB-time rule, property test conventions).
    - Record in a short note which steering rule influenced which decision (evidence for 6.6).
    - _Requirements: 33.2, 33.4_

  - [x] 0.9 Sync design.md with approved amendments and resolved decisions
    - Edit design.md status sections only: mark amendments A-1 to A-14 as approved and applied in requirements.md, mark D-8 as deferred to P1, D-10 as resolved (deadline 2026-12-04 2:00 PM PT, 100% newly created, user-confirmed), D-18 as resolved (never persist external credentials), and update the decisions index and sections 15 and 16 accordingly.
    - Do not change technical design content.
    - _Requirements: 36.1, 36.2_
    - _Design: decisions index, 15, 16_

  - [x] 0.10 Requirement clean-up (needs user approval before editing requirements.md)
    - Ask the user to approve these edits. Do NOT edit requirements.md until approved; if approved, apply them in a separate step.
    - (a) Req 38.4 says the Backend rejects "a new TestRun" with HTTP 503, but P0 has no separate TestRun request. Proposed text: "an Examination that cannot acquire a job lease".
    - (b) Req 36.9 lets polish items be reduced, while Req 27.3 lists the Watcher and forensic whispers as required UI surfaces. Proposed clarification: under the 36.9 cut line they may be reduced to static or simple versions.
    - (c) Req 25.8 mentions `clientRequestId` without its idempotency semantics. Proposed addition (design 3.11): a repeated `POST /examinations` with the same `clientRequestId` in the same Session returns the existing Examination (200 if terminal, 202 if RUNNING) and creates no second Examination.
    - _Requirements: 38.4, 36.9, 27.3, 25.8_

  - [x] 0.11 Checkpoint - Phase 0 gate
    - Gate: static export build passes; V-1 and V-6 results recorded; D-1, D-5 and D-7 confirmed or reopened with the user.
    - Ensure all tests pass, ask the user if questions arise.

- [ ] 1. Phase 1: Deployed walking skeleton (D3 to D4)
  - [x] 1.1 Test harness
    - Add `docker-compose.yml` with `postgres:16`, Jest projects for contracts, backend (unit and integration) and frontend, helper to migrate a fresh schema per test file (`prisma migrate deploy`) and to build a Nest testing module with an overridable Gemini gateway (not yet present: placeholder token).
    - Configure fast-check globally: `numRuns: 100`, seed and counterexample printed on failure (a Jest setup file that sets `fc.configureGlobal` with `verbose` and logs the seed).
    - Add `pnpm test`, `pnpm test:unit`, `pnpm test:integration` scripts and include them in CI.
    - _Requirements: 32.1, 32.2, 32.6, 32.7_
    - _Design: 8.1, 8.2_

  - [x] 1.2 Prisma schema and migration `0001_init`
    - Implement the schema of design 5.2 (all models, enums, `@map`s, `Timestamptz(3)`, cascades) and the raw SQL of design 5.3 (`examination_one_running_per_patient`, patient kind/seed check, token hash check, gemini counts check, `maintenance_state` seed row). Replace the spike migration from 0.4.
    - Run `prisma validate` and `migrate deploy` against the test container.
    - _Requirements: 5.10, 5.11, 20.3, 20.4, 24.2, 38.6_
    - _Design: 5.1 to 5.3_

  - [x] 1.3 Contracts package
    - Implement Zod schemas in `packages/contracts`: enums, `TestCase`, `ExpectedOutcome`, `ExecutionResult`, `Finding`, `AutopsyReport`, `VerificationAttempt`, `ExaminationView` and other view DTOs, error envelope, shared constants, and `labelForExecutionMode` (design 3.5.1).
    - Keep the package free of Node-only code so it is bundled into the browser.
    - _Requirements: 11.1, 11.3, 37.1, 37.3, 37.4_
    - _Design: 2.3, 3.5.2, 4.1_

  - [x] 1.4 Backend environment schema and config
    - Implement the Zod environment schema with all variables of design 3.2.3 and startup invariants of design 3.9 (renewal interval < TTL/2, `JOB_MAX_MS <= EXAM_MAX_MS`, `EXAM_MAX_MS + FINALIZE_GRACE_MS < LEASE_TTL_MS`, `LEASE_RENEW_TIMEOUT_MS < LEASE_RENEW_INTERVAL_MS`, `GEMINI_TIMEOUT_MS + EXEC_RESERVE_MS < EXAM_MAX_MS`, positive limits, `EXTERNAL_TESTING_ENABLED=false`).
    - Fail startup with a descriptive error that names variables but never prints secret values; mask secrets in any config dump.
    - Update `.env.example` to match.
    - _Requirements: 23.1, 23.2, 23.4, 38.9, 38.12_
    - _Design: 3.2.3, 3.9_

  - [x] 1.5 CORS, HTTP hardening, logging, error filter
    - Register CORS first (exact `FRONTEND_ORIGIN`, methods `GET, POST, OPTIONS`, headers `Content-Type, X-Session-Token`, expose `Retry-After, X-Request-Id`, `Vary: Origin`, no credentials), then `helmet`, 16 KB body limit (413), no `X-Powered-By`.
    - Add the global exception filter that emits the error envelope with `requestId` and no internals, and `nestjs-pino` logging with the redaction paths of design 10 (session reference is the first 8 hex chars of the token hash only).
    - _Requirements: 23.3, 23.5, 25.8, 2.8, 21.11_
    - _Design: 2.5, 3.9, 7, 9, 10_

  - [x] 1.6 Write property test for Property 36: Environment invariants and CORS matching are exact
    - **Property 36: Environment invariants and CORS matching are exact**
    - Generate arbitrary env configurations and `Origin` strings.
    - **Validates: Requirements 23.3, 23.4, 38.9, 38.12**

  - [x] 1.7 Prisma service, DB retry and health endpoints
    - Implement `PrismaService` (adapter from 0.3, pool `max: 5`), `withDbRetry` (connection-class errors only, 4 attempts, 0.5/1/2/4 s), `GET /health/live` (no DB) and `GET /health/ready` (`SELECT 1` with retry, `migrationHead`, 503 + `Retry-After: 3`). Both exempt from SessionGuard and the request window, with CORS headers.
    - Integration test: live returns 200 with DB down; ready returns 503 when DB is unreachable and 200 otherwise.
    - _Requirements: 21.8, 21.9, 21.11, 24.1, 24.5, 24.6_
    - _Design: 3.3, 3.10_

  - [x] 1.8 Seed definitions and SeedRegistry
    - Implement the `SeedDefinition` Zod schema and the three seeds (Auth/Login, Ledger/Transfer, Profile/Update) exactly as in design 3.5.4 and 3.5.6: baseline, Expected_Baseline, Primary_Vulnerability, treatment, source context, ordered rules, nine-category `contract`, nine `fallbackPayloads`, autopsy template, synthetic flags.
    - Unit test that every seed parses, has all nine contract and fallback keys, exactly one `primaryVulnerability` rule, and only synthetic values.
    - _Requirements: 5.2, 5.3, 5.7, 5.8, 15.9_
    - _Design: 3.5.4, 3.5.6_

  - [x] 1.9 Session token utilities
    - Implement in `packages/contracts` the base64url token generator (32 random bytes, Web Crypto), the validator `^[A-Za-z0-9_-]{43}$`, and in the backend the SHA-256 hex hash function.
    - _Requirements: 2.1, 2.6, 2.8, 20.3_
    - _Design: 3.4_

  - [x] 1.10 Write property test for Property 17: Token validation accepts exactly canonical tokens
    - **Property 17: Token validation accepts exactly canonical tokens**
    - **Validates: Requirements 2.1, 2.6**

  - [x] 1.11 SessionGuard, SessionService, Patient endpoints
    - Implement `SessionGuard` (header, validation, hash, lookup with DB time; 400/401 codes), `SessionService.createOrResume` with the transaction of design 3.4 (global `pg_advisory_xact_lock`, resume first, idempotent seeding with `ON CONFLICT DO NOTHING`; creation budget, active cap and storage guard are added in 3.7), and the endpoints `POST /sessions`, `GET /session`, `GET /patients`, `GET /patients/:patientId`, `POST /patients/:patientId/admit` with class-validator DTOs (`whitelist`, `forbidNonWhitelisted`, UUID <= 64 chars), 404 for other-Session resources.
    - Admission accepts an empty object only; `url`, `headers`, `payload`, `label`, `method` give 400 (external URL gives `EXTERNAL_NOT_AVAILABLE`).
    - Integration tests for create, resume, malformed token, expired session, unknown field.
    - _Requirements: 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 5.1, 5.5, 5.10, 5.11, 5.12, 6.1, 6.2, 6.3, 6.4, 6.9, 20.1, 20.2, 25.8_
    - _Design: 3.4, 4.1 endpoints 3 to 7_

  - [x] 1.12 Write property test for Property 16: Only the token hash is stored and logged material never contains the token
    - **Property 16: Only the token hash is stored and logged material never contains the token**
    - Capture log output, error bodies and headers.
    - **Validates: Requirements 2.8, 20.3**

  - [x] 1.13 Write property test for Property 18: Every Session holds exactly three distinct seeded Patients
    - **Property 18: Every Session holds exactly three distinct seeded Patients**
    - Real PostgreSQL, concurrent interleavings (small `numRuns`).
    - **Validates: Requirements 2.3, 2.4, 2.5, 2.10, 5.1, 5.10, 5.11, 6.1, 6.2, 6.15**

  - [x] 1.14 Write property test for Property 19: Invalid and extra input is rejected without side effects
    - **Property 19: Invalid and extra input is rejected without side effects**
    - **Validates: Requirements 6.3, 6.4, 6.9, 25.8**

  - [x] 1.15 Write property test for Property 20: Sessions are isolated
    - **Property 20: Sessions are isolated**
    - **Validates: Requirements 20.1, 20.2**

  - [x] 1.16 Frontend API client and token storage
    - Implement the API client: absolute URL from `NEXT_PUBLIC_API_BASE_URL` (build fails if missing or not https outside localhost), Zod parsing of every response with `packages/contracts`, per-call timeouts of design 4.3.2, `X-Session-Token` header only.
    - Implement token storage order `localStorage` then `sessionStorage` then memory with a visible notice, read only inside effects.
    - Add Zustand store skeleton (`gate`, `session`, `patients`, `selection` mirrored to `?patient=`).
    - _Requirements: 2.1, 2.2, 22.1, 22.2, 22.3, 21.12_
    - _Design: 4.3.1, 4.3.2_

  - [x] 1.17 Awakening state machine and screen
    - Implement a pure reducer for the gate states of design 3.10 (CHECKING, WAKING, FAILED, READY, SESSION_INIT, CAPACITY, ACTIVE), the probe classification (200 ready; network error, timeout, 429, 502, 503, 504 waking), backoff `1 s x 1.6^n` capped at 8 s with jitter, max total wait 120 s, Retry control and diagnostics (target origin, last error category, attempts, elapsed).
    - Build the Awakening screen with the text "Awakening Facility Telemetry Systems..." and the three rotating messages; static text under reduced motion.
    - The facility UI mounts only after ACTIVE.
    - _Requirements: 21.1, 21.2, 21.3, 21.4, 21.5, 21.6, 21.7, 21.10, 21.13, 21.14_
    - _Design: 3.10_

  - [x] 1.18 Write property test for Property 34: The Awakening machine backs off within bounds and classifies waking correctly
    - **Property 34: The Awakening machine backs off within bounds and classifies waking correctly**
    - **Validates: Requirements 21.5, 21.6, 21.13**

  - [x] 1.19 SessionBootstrap, minimal facility UI and help stub
    - Implement `SessionBootstrap` (token, `POST /sessions`, 401 recovery with notice, capacity notice with Retry-After backoff), a minimal `FacilityShell` listing the three Patients with an Admit button (state only, `?patient=` mirrored), and a `/help/` stub with the simulation limitation text of Req 37.6.
    - Use `labelForExecutionMode` only; no use of the word "real".
    - _Requirements: 2.7, 6.1, 21.13, 27.4, 37.6_
    - _Design: 4.3.1, 4.3.3_

  - [~] 1.20 Render deployment of both services
    - Write `render.yaml` (or document dashboard settings) for `sanitarium-web` (Static Site, publish `apps/frontend/out`) and `sanitarium-api`, with CSP and `X-Content-Type-Options` headers (V-8; if unsupported, add the `<meta http-equiv>` CSP fallback).
    - Follow the deployment ordering of design 3.2.5, set env vars, deploy, verify the real URLs and fix `FRONTEND_ORIGIN` if needed.
    - Run the CORS preflight `curl` of design 3.2.5 step 6 (exact origin allowed, wrong origin gets no header) and `curl -I` the site for headers.
    - _Requirements: 21.11, 22.8, 23.3, 23.7, 34.1, 34.2_
    - _Design: 3.2.1, 3.2.2, 3.2.5, 9, gate V-8_

  - [~] 1.21 Cold start, post-deployment checklist, initial deployment docs
    - Measure cold start (sleep 15+ minutes, load the site, time to READY) and record in `docs/deployment.md`. Compare `pg_database_size` with the Neon console value (V-5). Check whether `healthCheckPath` affects spin-down (V-7).
    - Write the initial `docs/deployment.md`: topology, commands, env tables (design 3.2.3), post-deployment checklist (readiness, cross-origin request, Session creation, journey placeholder), cold-start result.
    - Run the checklist minus the journey on Render.
    - _Requirements: 34.1, 34.2, 34.3, 26.4_
    - _Design: 3.2.6, 12, gates V-2 (baseline), V-5, V-7_

  - [~] 1.22 Checkpoint - Phase 1 gate
    - Gate: the post-deployment checklist (Req 34.3) minus the journey passes on Render; a cross-origin request works; cold-start behavior observed (V-2 baseline timing).
    - Ensure all tests pass, ask the user if questions arise.

- [ ] 2. Phase 2: Full Demo_Lab journey with deterministic fallbacks (D5 to D8)
  - [x] 2.1 SimEngine
    - Implement the pure, total `simulate(seed, payload, treatmentState)` with the ordered rule kinds of design 3.5.3 (`bodyObject`, `maxBodyBytes`, `required`, `type`, `range`, `maxLength`, `pattern`, `unknownKeys`, `leakOnPattern`, `primaryVulnerability`, `success`), using `Object.hasOwn` and null-prototype copies only (no `Object.assign` on parsed input).
    - Only `primaryVulnerability` reads Treatment_State. Produce the fixed synthetic stack traces and numeric substitution of design 3.5.6.
    - _Requirements: 5.4, 5.9, 12.4, 12.9_
    - _Design: 3.5.3, 3.5.6_

  - [x] 2.2 Write property test for Property 13: Treatment affects only the trigger condition
    - **Property 13: Treatment affects only the trigger condition**
    - **Validates: Requirements 5.9, 12.10, 17.3, 17.11, 18.2**

  - [x] 2.3 DemoLabExecutor and Executor port
    - Implement the `Executor` port and `DemoLabExecutor`: read `treatment_state` (state, version, reset_epoch) on every call, call `simulate`, measure latency, set `executionMode = DIRECT_SERVICE_INVOCATION` from the class itself, record `matchedVulnerabilityId` and treatment meta, truncate body (8 KB) and stack (4 KB) with truncation flag, never throw for simulated faults, no network socket, no Demo_Lab HTTP route.
    - _Requirements: 11.1, 11.2, 11.3, 12.1, 12.2, 12.3, 12.5, 12.8, 12.9, 12.10, 37.1, 37.2_
    - _Design: 3.5.1, 3.5.2_

  - [x] 2.4 Write property test for Property 14: The simulation is total and never faults the process
    - **Property 14: The simulation is total and never faults the process**
    - Arbitrary JSON including `__proto__` keys, any seed and Treatment_State.
    - **Validates: Requirements 11.1, 11.3, 12.4, 12.5, 12.9, 37.1**

  - [x] 2.5 Table-driven seed results test
    - Test the 27 category payloads (3 Patients x 9 categories) in both VULNERABLE and TREATED states against the expected status and class tables of design 3.5.6. Assert Baseline matches Expected_Baseline for all three seeds, and exactly one primary finding per Patient.
    - _Requirements: 5.7, 5.9, 7.4, 17.11, 18.11_
    - _Design: 3.5.6_

  - [x] 2.6 OutcomeRules
    - Implement `expectedFor(category, seed)` with the default `NO_SERVER_ERROR` for a missing rule; no other input.
    - _Requirements: 8.9, 8.12_
    - _Design: 3.5.5_

  - [x] 2.7 Classifier
    - Implement the rule table S1, S2, C1 to C5 of design 3.5.5 as a pure function returning class, `ruleId`, severity, confidence and justification; never read AI notes or `meta`. Set `isPrimary` in the orchestrator from `matchedVulnerabilityId`.
    - Unit tests for each rule row.
    - _Requirements: 14.1, 14.2, 14.3, 14.5, 14.6, 14.7, 14.8_
    - _Design: 3.5.5_

  - [x] 2.8 Write property test for Property 4: Classifier returns exactly one deterministic class with a justification
    - **Property 4: Classifier returns exactly one deterministic class with a justification**
    - **Validates: Requirements 14.1, 14.2, 14.3, 14.5, 14.6**

  - [x] 2.9 Write property test for Property 5: A server error is not escalated without an evidence rule
    - **Property 5: A server error is not escalated without an evidence rule**
    - **Validates: Requirements 14.7**

  - [x] 2.10 Fallback_Generator
    - Implement `fallbackTests(seed)` returning the nine deterministic TestCases from `seed.fallbackPayloads` with the name/purpose/concern templates of design 3.7.6, ids from uuid v5 of `examinationId + category`, no `aiNote`, fixed order. Deep-copy payloads (no shared references with the baseline).
    - _Requirements: 8.3, 8.8, 9.7_
    - _Design: 3.7.6_

  - [x] 2.11 Write property test for Property 28: The Fallback_Generator is deterministic and complete
    - **Property 28: The Fallback_Generator is deterministic and complete**
    - **Validates: Requirements 8.3, 9.4, 9.7**

  - [x] 2.12 `acceptAiTests` and TestGenerator (fallback path)
    - Implement the pure `acceptAiTests(raw, seed)` of design 3.7.3 (strict item parse, discard reasons, `payloadJson` parse, depth/length/size limits, dedupe, attach `expectedOutcome` from OutcomeRules, cap 10, top up from the Fallback_Generator when fewer than 8 or categories missing, per-case `source`).
    - Implement `TestGenerator.generate` returning the fallback set (`DETERMINISTIC_FALLBACK`, reason `NOT_CONFIGURED`) while no Gemini gateway exists yet; the gateway is added in 4.6 and 4.7.
    - _Requirements: 8.2, 8.4, 8.5, 8.6, 8.7, 8.9, 8.10, 8.11, 8.12, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.8_
    - _Design: 3.7.3_

  - [x] 2.13 Write property test for Property 1: Generated test sets are valid
    - **Property 1: Generated test sets are valid**
    - Mix of valid, invalid, oversized, over-nested, duplicate AI items with fallback.
    - **Validates: Requirements 8.2, 8.3, 8.4, 8.5, 8.7, 10.5, 10.6**

  - [x] 2.14 Write property test for Property 2: Baseline payload is never mutated
    - **Property 2: Baseline payload is never mutated**
    - **Validates: Requirements 8.6**

  - [x] 2.15 Write property test for Property 3: Expected outcomes come only from Outcome_Rules
    - **Property 3: Expected outcomes come only from Outcome_Rules**
    - **Validates: Requirements 5.7, 8.9, 8.10, 8.11, 8.12, 10.8, 14.8**

  - [x] 2.16 ExaminationOrchestrator and endpoints (synchronous)
    - Implement `POST /examinations` (`{patientId, clientRequestId}`; 200 terminal or 202 RUNNING for the same `clientRequestId`), `GET /examinations/:id`, `POST /examinations/:id/continue`, `GET /patients/:patientId/examinations?limit=`: idempotency lookup, insert RUNNING (unique-running index gives 409 `EXAMINATION_IN_PROGRESS`), Baseline, `matchesExpectedBaseline` (BASELINE_FAILED), generation via TestGenerator, persist TestCases, execute and classify each, persist results and findings, finalize COMPLETED. Handler ignores client socket close.
    - Leases, deadlines and quotas are added in Phase 3 on this same orchestrator.
    - Integration tests with the DB: full run for each seed, baseline mismatch, idempotent `clientRequestId`, 409.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.9, 7.12, 8.1, 11.2, 14.5, 20.5, 25.8, 29.6_
    - _Design: 3.11, 3.5.7, 4.1 endpoints 8 to 11_

  - [x] 2.17 TreatmentService and endpoints
    - Implement apply (idempotent, `FOR UPDATE`, version increment, 409 while an Examination is RUNNING) and reset (no-op when already VULNERABLE, `ResetEvent` insert, `reset_epoch` increment, history untouched) as in design 3.8, and `POST /patients/:patientId/treatment` and `POST /patients/:patientId/reset`.
    - Prune ResetEvents above 50 per Patient in the reset transaction.
    - _Requirements: 17.2, 17.3, 17.6, 17.7, 17.8, 17.9, 17.10, 17.13, 17.14, 19.1, 19.2, 19.3, 19.4, 19.7, 19.8, 25.5_
    - _Design: 3.8_

  - [x] 2.18 Write property test for Property 10: Treatment operations are idempotent and isolated
    - **Property 10: Treatment operations are idempotent and isolated**
    - Model-based against an in-memory reference model.
    - **Validates: Requirements 5.4, 17.7, 17.8, 19.3**

  - [x] 2.19 Write property test for Property 11: Concurrent apply and reset serialize
    - **Property 11: Concurrent apply and reset serialize**
    - Real PostgreSQL, small `numRuns`.
    - **Validates: Requirements 17.9**

  - [x] 2.20 Write property test for Property 12: Reset restores the initial state and preserves history
    - **Property 12: Reset restores the initial state and preserves history**
    - **Validates: Requirements 19.1, 19.2, 19.4**

  - [x] 2.21 AutopsyService (deterministic) and endpoints
    - Implement rule-based AutopsyReport generation from the Classifier rule, the finding evidence and `seed.autopsyTemplate` plus `sourceContext` before/after (exact patch for Demo_Lab, `isExactPatch` false without source context), one report per finding (repeat returns the stored one), `POST /findings/:id/autopsy` (400 `NOT_APPLICABLE` for VALID_REJECTION), `GET /findings/:id`. Deterministic observation and AI interpretation stored in separate fields. The Gemini path is added in 4.9.
    - _Requirements: 14.4, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.9, 15.12_
    - _Design: 3.7.7, 4.1 endpoints 12 and 13_

  - [x] 2.22 Write property test for Property 8: Stored contracts round-trip
    - **Property 8: Stored contracts round-trip**
    - TestCase, AutopsyReport, ExecutionResult through the real database.
    - **Validates: Requirements 10.8, 15.2, 32.3.7**

  - [x] 2.23 VerificationService and endpoint
    - Implement `POST /findings/:id/verify-cure` per design 3.8: NOT_COVERED for non-primary findings (no replay, no attempt), replay of the stored Original_Payload and the valid baseline, assertions A1 to A6, pure `overallVerdict`, persisted `VerificationAttempt` with Execution_Mode of every evidence and the treatment snapshot. Execution quota reservation is added in 3.6.
    - _Requirements: 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.9, 18.10, 18.12, 37.5_
    - _Design: 3.8_

  - [x] 2.24 Write property test for Property 6: Verify Cure passes if and only if all assertions pass
    - **Property 6: Verify Cure passes if and only if all assertions pass**
    - **Validates: Requirements 18.4, 18.5**

  - [x] 2.25 Write property test for Property 7: Verify Cure is scoped to the Primary_Vulnerability
    - **Property 7: Verify Cure is scoped to the Primary_Vulnerability**
    - **Validates: Requirements 18.10, 18.12**

  - [x] 2.26 Write property test for Property 9: Replay uses the stored Original_Payload
    - **Property 9: Replay uses the stored Original_Payload**
    - **Validates: Requirements 6.7, 16.7, 18.1**

  - [x] 2.27 Frontend examination flow and results views
    - Add store slices (`examination`, `findings`), `ExaminationPanel` (Begin Examination, stages, generation source badge, fallback reason), the `POST /examinations` call with `clientRequestId` and 105 s timeout (202 and timeout re-send handled in 3.14), `ExecutionResultsView` (per-row name, category, source label, expected outcome text, status, class chip with icon and text, latency, mode label from `labelForExecutionMode`, "NOT EXECUTED" rows, escaped bodies and stacks), `FindingsList`, and a plain text telemetry status line.
    - Render all model output, bodies and stacks as text nodes only.
    - _Requirements: 7.9, 7.10, 8.5, 12.6, 14.4, 16.5, 27.3, 28.2, 37.3, 37.4_
    - _Design: 4.3.2, 4.3.3_

  - [x] 2.28 Write property test for Property 15: Labels depend only on the recorded Execution_Mode
    - **Property 15: Labels depend only on the recorded Execution_Mode**
    - **Validates: Requirements 12.6, 37.3, 37.4**

  - [x] 2.29 Write property test for Property 38: Untrusted text renders as text
    - **Property 38: Untrusted text renders as text**
    - **Validates: Requirements 16.5**

  - [x] 2.30 Frontend autopsy, treatment, reset and Verify Cure panels
    - Add `AutopsyPanel` (separate blocks for deterministic observation and AI interpretation, root cause, remediation, `CodeCompare` with copy buttons), `TreatmentControls` (shown for the primary finding only, names the single weakness resolved, "simulated patch" notice, other findings say not resolved), Reset with confirm dialog and history-preserved message, `BEFORE RESET` markers and per-attempt treatment snapshot, and `VerifyCurePanel` (before and after side by side, assertion table, scope disclaimer, NOT COVERED list, execution mode labels).
    - _Requirements: 15.8, 17.1, 17.4, 17.5, 17.11, 17.12, 18.7, 18.8, 18.11, 19.5, 19.6, 27.3, 37.5_
    - _Design: 4.3.3_

  - [x] 2.31 Write property test for Property 37: "BEFORE RESET" is determined by reset epochs
    - **Property 37: "BEFORE RESET" is determined by reset epochs**
    - **Validates: Requirements 19.5, 19.6**

  - [~] 2.32 Kiro custom agents
    - Create and commit through Kiro the `security-review` agent (prompt: checklist of design section 9 plus `security.md`; scope: auth, limiter, redactor, CORS, prompts, executors) and the `qa-journey` agent (drafts and updates Playwright steps from the requirements journey and runs them).
    - Run `security-review` once on the current code as a trial and record the findings for `docs/kiro-development.md`.
    - _Requirements: 33.3, 33.4, 33.5_
    - _Design: 8.6_

  - [x] 2.33 Playwright journey (local stack)
    - Add a script that starts the local stack (backend without `GEMINI_API_KEY` against the Docker Postgres, `out/` served statically) and Playwright tests: Admission, Baseline, tests labeled "DETERMINISTIC FALLBACK", Execute, Flatline visible as text, Autopsy, Apply Treatment, Verify Cure PASS with before/after, Recovery, and a separate assertion that the valid baseline still succeeds after treatment. Run with `EXTERNAL_TESTING_ENABLED=false`.
    - Add the Playwright job to CI.
    - _Requirements: 32.4, 32.5, 32.6, 32.9_
    - _Design: 8.3_

  - [~] 2.34 Deploy and run the deployed journey (D8 hard rule)
    - Deploy to Render with no Gemini key, run the full journey on the deployed URL for all three Patients, then Reset each. Update the post-deployment checklist in `docs/deployment.md` with the journey result.
    - If the journey does not work end to end by D8, stop other work and fix this first.
    - _Requirements: 34.3, 36.5, 36.6_
    - _Design: 13_

  - [~] 2.35 Checkpoint - Phase 2 gate
    - Gate: unit and property tests for Properties 1 to 15 pass (Property 28 also passes, written with the Fallback_Generator); Playwright journey passes locally; deployed journey works with no Gemini key.
    - Ensure all tests pass, ask the user if questions arise.

- [ ] 3. Phase 3: Limits, leases and restart safety (D9 to D10)
  - [x] 3.1 LeaseService
    - Implement acquire (advisory xact lock per kind, lazy reclaim by DB time, count under limit, random 128-bit owner token), conditional renew, owner-checked release and reclaim, using the SQL of design 3.13. Reclaim also runs at startup.
    - _Requirements: 38.6, 38.10, 38.13, 38.15, 38.16, 38.17, 38.24_
    - _Design: 3.13_

  - [x] 3.2 Write property test for Property 23: Lease reclaim depends only on database time and renewal
    - **Property 23: Lease reclaim depends only on database time and renewal**
    - **Validates: Requirements 38.13, 38.15**

  - [x] 3.3 Write property test for Property 24: Leases honor ownership and the slot limit under concurrency
    - **Property 24: Leases honor ownership and the slot limit under concurrency**
    - Real PostgreSQL, small `numRuns`.
    - **Validates: Requirements 38.10, 38.16, 38.17**

  - [x] 3.4 Examination run controller (deadline, renewal, abort, finalize)
    - On the orchestrator add: EXAMINATION lease at start and JOB lease for the TestRun, one `AbortController` per run, deadline timer `EXAM_MAX_MS`, self-rescheduling renewal ticker (30 s, 10 s renewal timeout, abort with `LeaseLostError`), `signal.throwIfAborted()` between TestCases, `ABORTED_TIMEOUT` and `INTERRUPTED` finalization within `FINALIZE_GRACE_MS`, `NOT_EXECUTED` marking, owner-token release in `finally`, timers cleared.
    - Add orphan interruption (`RUNNING` without unexpired lease becomes `INTERRUPTED`) and lazy reclaim on `GET /examinations/:id` and at startup; make apply/reset 409 also check unexpired leases. Return 503 `CAPACITY` with `Retry-After` when no Examination or job slot is free.
    - _Requirements: 7.7, 7.12, 11.9, 11.10, 17.14, 19.8, 38.2, 38.4, 38.7, 38.10, 38.12, 38.14, 38.15, 38.18_
    - _Design: 3.11, 3.13_

  - [x] 3.5 Write property test for Property 31: The Examination pipeline keeps its invariants under faults and slow clocks
    - **Property 31: The Examination pipeline keeps its invariants under faults and slow clocks**
    - Fake clock, injected delays, faults and renewal failures.
    - **Validates: Requirements 7.1, 7.3, 7.7, 7.11, 11.9, 38.12, 38.18**

  - [x] 3.6 Per-Session execution quota
    - Implement the DB-backed per-Session counter (`exec_window_start`, `exec_count`, 300 per 24 h) with atomic reserve and refund of unused executions; Examination reserves `1 + MAX_CASES`, Verify Cure reserves 2; 429 `session_execution_quota` with remaining count and reset time in `limit` metadata.
    - Return `quota` in `SessionView`.
    - _Requirements: 11.4, 11.5, 11.6, 25.1, 38.11_
    - _Design: 3.11, 4.1_

  - [x] 3.7 Session creation budget, active cap, storage guard, request window
    - Inside the create-Session transaction add the creation-rate count (10 per minute by DB time), `MAX_ACTIVE_SESSIONS`, and `DB_SIZE_GUARD_MB` check (resume path still works at capacity). Return 429 or 503 with `Retry-After` and `limit = { scope, name, store, limit, windowSeconds }` metadata.
    - Add the in-memory overall request window (120 per minute), exempting health routes, documented as best-effort.
    - _Requirements: 2.11, 25.3, 25.9, 38.1, 38.3, 38.8, 38.11, 38.21, 38.22, 38.25_
    - _Design: 3.4, 3.13, 11_

  - [x] 3.8 GeminiBudget
    - Implement `GeminiBudget.tryConsume()` with the single conditional upsert of design 3.7.5 (Pacific-time day key, UTC minute key, consumed before the call, never refunded; zero rows means `RATE_LIMIT`).
    - _Requirements: 9.6, 38.5, 38.6, 38.19, 38.20, 38.24_
    - _Design: 3.7.5_

  - [x] 3.9 Write property test for Property 25: Database-backed counters survive restarts and never over-admit
    - **Property 25: Database-backed counters survive restarts and never over-admit**
    - Simulated restart = fresh limiter or Nest testing module on the same database.
    - **Validates: Requirements 9.6, 11.4, 11.5, 11.6, 38.5, 38.19, 38.20, 38.21, 38.22, 38.23**

  - [x] 3.10 Last-activity throttle, CleanupService, retention
    - Implement the throttled conditional `UPDATE` of design 3.4 (5 minutes) called by meaningful endpoints only. Implement `CleanupService.maybeRun()` (CAS claim on `maintenance_state`, `FOR UPDATE SKIP LOCKED` batch of 100, predicate re-checked, expired leases and old `gemini_quota` rows removed, failure backoff 5 minutes, never throws) triggered after Session creation, never awaited.
    - Implement retention: keep 10 Examinations per Patient (oldest deleted with children after a new one finishes) and expose `deletedHistoryCount`.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 25.5_
    - _Design: 3.4, 5.4_

  - [x] 3.11 Write property test for Property 21: Activity and expiry follow database time
    - **Property 21: Activity and expiry follow database time**
    - **Validates: Requirements 3.2, 3.3, 3.6, 3.7, 25.3**

  - [x] 3.12 Write property test for Property 22: Cleanup never deletes active Sessions and respects its bounds
    - **Property 22: Cleanup never deletes active Sessions and respects its bounds**
    - **Validates: Requirements 4.2, 4.3, 4.5, 4.7, 20.4**

  - [x] 3.13 Write property test for Property 32: Stored text is truncated exactly at its limit and history is retained by count
    - **Property 32: Stored text is truncated exactly at its limit and history is retained by count**
    - **Validates: Requirements 7.5, 15.7, 25.4, 25.5**

  - [x] 3.14 Frontend interruption, polling and capacity handling
    - Implement the polling controller (1.5 s interval, only while `RUNNING`, stop on terminal status or 150 s, exponential backoff on 429/503), re-send of the same `clientRequestId` after a 105 s timeout or dropped connection, the notices "EXAMINATION INTERRUPTED" and "EXAMINATION ABORTED: TIME LIMIT EXCEEDED" with counts and reason, retained results, no class for NOT_EXECUTED, themed capacity notice, and 401 recovery.
    - _Requirements: 7.8, 7.10, 7.11, 21.13, 29.7, 29.8, 29.9, 38.18_
    - _Design: 3.12, 4.3.2_

  - [x] 3.15 Write property test for Property 35: The polling controller polls only while RUNNING and backs off
    - **Property 35: The polling controller polls only while RUNNING and backs off**
    - **Validates: Requirements 29.7, 29.8, 29.9**

  - [x] 3.16 Integration drills
    - Jest and Supertest tests against real PostgreSQL: Examination exceeding the cap is aborted and lease released; renewing lease survives past the TTL; non-renewed lease reclaimed after the TTL by DB time; former owner cannot renew; concurrent acquisition never exceeds slots (Req 32.10). Simulated restart drill: running Examination becomes `INTERRUPTED`, counters and leases persist, only the in-memory window resets, each rejection response exposes its store (Req 32.11). CORS headers on 401/413/429/503 responses; limit metadata shape.
    - _Requirements: 32.2, 32.10, 32.11, 38.7, 38.19, 38.23, 38.25_
    - _Design: 8.4_

  - [~] 3.17 Test-only delay injection and Render long-request and restart drill (V-2)
    - Add a config flag for test-only delay injection that fails environment validation when set in production builds. Use it deployed (flag temporarily enabled on a throwaway deploy) to force an 85 s Examination through the Render proxy and record whether it completes; if the proxy cuts earlier, lower `EXAM_MAX_MS` and `JOB_MAX_MS` and re-verify the invariants.
    - Restart the Render service manually during a running Examination and record that it ends `INTERRUPTED`. Record both results in `docs/deployment.md`.
    - _Requirements: 7.7, 7.10, 7.11, 34.8, 38.7_
    - _Design: 3.12, gate V-2_

  - [~] 3.18 Load check for concurrent Examinations (V-3)
    - Write `scripts/load-check.ts` that runs N parallel Examinations against the deployed API, observe memory and latency, confirm 2 concurrent Examinations are stable and a third is rejected with 503. Adjust limits if needed. Record results.
    - _Requirements: 38.1, 38.2, 38.4_
    - _Design: gate V-3, 11_

  - [~] 3.19 Security review (run 1)
    - Run the `security-review` agent over auth, limiter, leases, CORS, executors and logging. Record findings and resolutions in a short note under `docs/` for `docs/kiro-development.md`, and fix issues found.
    - _Requirements: 33.3, 33.4_
    - _Design: 9_

  - [~] 3.20 Checkpoint - Phase 3 gate
    - Gate: lease and restart integration tests (Req 32.10, 32.11) pass; load check of slots on Render (V-3) done; Properties 16 to 25, 31 and 32 pass.
    - Ensure all tests pass, ask the user if questions arise.

- [ ] 5. Phase 5: UI polish and accessibility (D12 to D14)

  Note: Order changed 2026-11-21 (user-approved): Phase 5 runs before Phase 4. Task IDs are unchanged.

  Note (A-15, 2026-11-22): tasks are listed in the user-agreed order of work, so IDs are not in numeric order. New tasks 5.13 to 5.37 continue after 5.12 so that existing references stay valid. The ui-ux steering file was updated to A-15 on 2026-11-22 (Appendix B item 14 Q6); where it differs, requirements.md (A-15) and design 4.3.x win. Verification commands used below: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm check:static`, `pnpm format:check`, `pnpm --filter frontend build:local`, `pnpm --filter frontend gate:export:local`, and `pnpm e2e:local` where the UI flow changes.
  - [x] 5.1 Theme tokens and contrast test
    - Implement the full theme tokens of design 4.3.6 and `theme.contrast.test.ts` computing WCAG contrast for the declared pairs (4.5:1 text, 3:1 large text and non-text strokes). Crimson not used for body text under 14 px.
    - Add the hospital-detail tokens approved 2026-11-21 (teal accent, EKG grid line color) to the theme and to the contrast test; follow the updated ui-ux steering file.
    - Superseded in part by A-15 (Req 27.1 amended): the dark tokens (`bg`, `panel`, `healthy`, `adverse`, `flatline`, `text`, `textMuted`, `border`, `onHealthy`) and the `accent` and `grid` tokens are replaced by the four Stage_Color_Sets of design 4.3.6. See 5.22 (color sets and rewritten contrast test) and 5.23 (stage themes and token migration). The WCAG helper in `apps/frontend/src/theme/contrast.ts` is reused.
    - _Requirements: 27.1, 27.2, 28.1_
    - _Design: 4.3.6_

  - [x] 5.2 `deriveEkgState`
    - Implement the pure `deriveEkgState` in `packages/contracts` with the table of design 4.3.4 (IDLE, STABLE, ADVERSE, FLATLINE, RECOVERED, reset note) and the visible texts.
    - _Requirements: 29.1, 29.2, 29.3, 29.4_
    - _Design: 4.3.4_

  - [x] 5.3 Write property test for Property 33: EKG state and whispers derive only from recorded data
    - **Property 33: EKG state and whispers derive only from recorded data**
    - The whisper part is extended in 5.9.
    - **Validates: Requirements 29.1, 29.2, 29.3, 29.4, 29.5**

  - [x] 5.4 EKG monitor component
    - Build `EkgMonitor` (mini on cards, large in workspace) drawing waveform points from ordered recorded results (2xx pulse, 4xx notch, 5xx flat), explicit idle label, `role="img"` with `aria-label` from the derived state, single `aria-live="polite"` region, static drawing under `prefers-reduced-motion`.
    - Superseded in part by A-15 (Req 28.3, 29.4, 29.11 to 29.18 amended or added): the sliding-highlight sweep is replaced by the bedside pen trace with an erase gap, fixed display rhythms, "NO PULSE", the history strip and "LEADS NOT CONNECTED". See 5.30, 5.31 and 5.33 (5.33 replaces `EkgMonitor` on cards and in the Room). The live region moves into the Status_Area in 5.18, so the monitor keeps no live region of its own.
    - _Requirements: 27.3, 27.5, 28.3, 28.5, 29.1, 29.2, 29.3, 29.4_
    - _Design: 4.3.5_

  Group 1: clarity layout (5.13 to 5.19). Keep the export gate and the e2e journey green after each task.

  - [x] 5.13 Contracts `deriveJourneyStep` and `PRIMARY_UNTREATED_IS_CRASH`
    - Add `packages/contracts/src/journey.ts` with the types of design 4.3.4.2 (`JourneyStep`, `JourneyAction`, `JourneyAttempt`, `JourneyInput`, `JourneyView`), the pure `deriveJourneyStep` (rows 7 down to 1, residual row R, `actionDisabled === running`) and `PRIMARY_UNTREATED_IS_CRASH = { AUTH_LOGIN: true, LEDGER_TRANSFER: true, PROFILE_UPDATE: false }`; export both from `packages/contracts/src/index.ts`.
    - `packages/contracts/src/journey.test.ts`: one table test per row (including BASELINE_FAILED giving `CONTINUE_EXAMINATION`, the residual row, step-3 label per seed, NOT_COVERED and no-op reset leaving the step unchanged, `running` changing only `actionDisabled`).
    - Extend `apps/backend/src/demo-lab/seed-registry.test.ts`: for every seed, `PRIMARY_UNTREATED_IS_CRASH[seedKey]` equals `primaryVulnerability.untreated.status >= 500 && primaryVulnerability.untreatedPassThrough === undefined`.
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm format:check`.
    - _Requirements: 27.21, 27.22, 27.34, 27.35, 27.38_
    - _Design: 4.3.4.2_

  - [x] 5.14 Write property test for Property 43: The journey step is a function of recorded data and follows the table order
    - **Property 43: The journey step is a function of recorded data and follows the table order**
    - File `packages/contracts/src/journey.property.test.ts`; generator over `JourneyInput` (any terminal status, findings with and without a primary, attempts with matching and stale treatment snapshots, `running` true or false).
    - **Validates: Requirements 27.21, 27.22, 27.34, 27.35, 27.38**

  - [x] 5.15 Journey_Step_Bar
    - Add `apps/frontend/src/lib/journey/journey-input.ts` (builds `JourneyInput` from the store: latest terminal Examination of the current reset epoch, primary autopsy flag, attempts, treatment, EKG reading, `PRIMARY_UNTREATED_IS_CRASH`, `running`) and `apps/frontend/src/components/journey/JourneyStepBar.tsx`: `<nav aria-label="Journey">`, ordered list of seven steps, `aria-current="step"`, visible text "Step N of 7: Label", collapsed text line plus seven markers under 600 px, fixed step 1 on the Admissions ward without calling the function.
    - Unit tests `journey-input.test.ts` and `journey-step-bar.test.tsx` (text per step, Profile/Update reads "Finding recorded", ward shows "Step 1 of 7: Admit").
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm check:static`, `pnpm format:check`.
    - _Requirements: 27.21, 27.22, 27.36_
    - _Design: 4.3.4.2, 4.3.9.1_

  - [x] 5.16 StepActionPanel and summary templates
    - Add `apps/frontend/src/lib/journey/summaries.ts` (the summary table of design 4.3.9.2, values from recorded data, singular forms by count, tabular numerals) and `apps/frontend/src/components/journey/StepActionPanel.tsx`: one maroon primary key for `JourneyView.action` with the key labels of 4.3.9.2, `aria-disabled="true"` and still focusable while `running` with "EXAMINATION IN PROGRESS", all other controls as secondary keys (Reset on steps 1 to 6, new Examination on step 7, controls on "BEFORE RESET" items), Reset through the existing `ResetControl` confirm dialog.
    - Unit tests: every summary row renders, no template contains the banned word, "potential" for POTENTIAL_SECURITY_ISSUE, "unhandled server error observed" for UNEXPECTED_CRASH, no "secure"; exactly one primary key per panel.
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm check:static`, `pnpm format:check`.
    - _Requirements: 27.23, 27.26, 27.34, 27.37, 17.5, 18.8_
    - _Design: 4.3.9.2_

  - [x] 5.17 Grouped ResultsOverview
    - Add `apps/frontend/src/lib/examination/results-overview.ts` (pure grouping: primary finding, other non-VALID_REJECTION findings, VALID_REJECTION count without the Baseline_Test, distinct recorded Execution_Modes) and `apps/frontend/src/components/examination/ResultsOverview.tsx`: collapsed label line (source label with fallback reason, one `labelForExecutionMode` label per distinct mode, "EXAMINATION INTERRUPTED" or "EXAMINATION ABORTED: TIME LIMIT EXCEEDED" with counts, "BASELINE_FAILED" with the secondary "CONTINUE EXAMINATION" key, "{n} NOT EXECUTED", "BEFORE RESET"), the primary full chart or the sentence "The tested payloads did not reproduce the primary weakness.", short cards with "NOT COVERED BY THIS TREATMENT" where Req 17.1 or 18.11 holds, the folded "{n} tests rejected correctly" line (`aria-expanded`), and "Show details" (`aria-expanded`, `aria-controls`) revealing the existing `ExecutionResultsView` and `FindingsList`.
    - Unit tests: grouping table, every required label present in the collapsed or detail view, folded line omitted at zero, keyboard toggle of Show details.
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm check:static`, `pnpm format:check`.
    - _Requirements: 27.24a, 27.24b, 27.25, 27.26, 7.8, 8.5, 17.1, 18.11, 37.3, 38.18_
    - _Design: 4.3.9.3_

  - [x] 5.18 Status_Area with the single aria-live region
    - Add `apps/frontend/src/components/status/StatusArea.tsx` and `apps/frontend/src/lib/status/announcer.ts`: `<section aria-label="Facility status">` under the header, visible list of every active mandatory notice keyed by kind (storage fallback, session expired, capacity, execution quota, request rate, Examination status with counts, polling stopped, already-initial reset), severity text plus icon plus role color, optional secondary retry key, no truncation or scrolling at 360 px; one visually hidden `<div aria-live="polite" aria-atomic="true">` fed by a one-at-a-time announcer queue.
    - Move every existing live region (`EkgMonitor`, `TelemetryStatusLine`, `ExaminationNotices`, capacity and session notices) to the announcer; give MUI `Alert` an explicit neutral role.
    - Unit tests: same-kind notice replaces the old one, announcer order, the rendered app tree holds exactly one `aria-live` element.
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm check:static`, `pnpm format:check`.
    - _Requirements: 27.27, 28.10_
    - _Design: 4.3.3, 4.3.9.4_

  - [x] 5.19 Wire the clarity layout and keep the journey green
    - Compose `FacilityApp`, `FacilityShell` and `PatientWorkspace` per design 4.3.3: Status_Area under the header, Journey_Step_Bar plus StepActionPanel at the top of the Room and the ward, ResultsOverview in place of the always-open results table, "OPEN ROOM" key on each Patient card.
    - Update the Playwright journey of 2.33 for the new layout (step text per step, primary key per step, open "Show details" before asserting "DETERMINISTIC FALLBACK" and mode labels) and keep the separate baseline-after-treatment assertion.
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm check:static`, `pnpm format:check`, `pnpm --filter frontend build:local`, `pnpm --filter frontend gate:export:local`, `pnpm e2e:local`.
    - _Requirements: 27.3, 27.21, 27.23, 27.36, 32.4, 32.5_
    - _Design: 4.3.3, 4.3.9_

  Group 2: static mock and handoff note (5.20, 5.21). 5.21 does not block decay work (groups 3 to 5).

  - [x] 5.20 Static mock of the flatline moment (DARK Room)
    - Add `apps/frontend/scripts/render-flatline-mock.tsx` that uses the existing static-markup fixture helper to render one DARK Room (Ledger/Transfer after a flatline: Journey_Step_Bar at step 3, StepActionPanel, beige casings, CRT with a flat trace and "NO PULSE", toe tag, "FLATLINE RECORDED" stamp, morgue-drawer frame, vignette and smears drawn statically) with the draft DARK values of design 4.3.6, written to `docs/mockups/flatline-dark-room.html`. No new route (static export keeps `/` and `/help/` only), no animation, no sound.
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm check:static`, `pnpm format:check`, `pnpm --filter frontend gate:export:local`.
    - _Requirements: 27.2, 27.6, 27.12, 27.18, 27.19, 29.15_
    - _Design: 4.3.6, 4.3.8_

  - [x] 5.21 Record the flatline mock for later user review
    - Record the mock in docs/handoff.md for later user review; does not block (user asked for no interruption). Note the path `docs/mockups/flatline-dark-room.html` and the draft DARK values it uses. 5.22 and later tasks proceed without waiting; any changes the user requests later are folded into design.md and the affected tasks then.

  Group 3: Stage_Color_Sets and decay (5.22 to 5.29).

  - [x] 5.22 Stage_Color_Sets and rewritten contrast test
    - Add `apps/frontend/src/theme/stage-color-sets.ts`: `STAGE_COLOR_SETS` for STERILE, STAINED, DIMMING (with `low` values for `room`, `casing`, `paper`) and DARK, the decorative colors, and `DECLARED_PAIRS` as `(stage, level, fg, bg, kind)` entries exactly as in design 4.3.6.
    - Rewrite `apps/frontend/src/theme/theme.contrast.test.ts` (reuse `contrast.ts`): every declared pair in all four stages and both DIMMING levels (4.5 text, 3.0 non-text, strokes and focus), the trace strokes on `crtSheen` and `crtGrid`, componentwise darkening (DIMMING low at or below high; DARK `room`, `casing`, `paper` at or below every other stage and level), and 21-step sampling of every crossfade into DARK with the DARK text colors.
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm format:check`.
    - _Requirements: 27.1, 27.6, 27.7, 28.1, 28.8, 28.9_
    - _Design: 4.3.6_

  - [x] 5.23 Stage themes and token migration
    - Add `stageTheme(stage)` (memoized, four MUI themes, focus ring 2 px `#2F5FD0` with 2 px offset) and `stageCssVars(stage)` (`--sc-*` properties) in `apps/frontend/src/theme/theme.ts`; the root layout uses the STERILE theme.
    - Migrate every component off the dark tokens and the `accent` and `grid` tokens in `apps/frontend/src/theme/tokens.ts` (casings, chart paper, inset CRT readouts for EKG, chips and Status_Area, maroon primary keys, beige secondary keys, casing sign plates for ward signs); state role colors only on `crtGlass`. Remove the old tokens once unused.
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm check:static`, `pnpm format:check`, `pnpm --filter frontend build:local`, `pnpm --filter frontend gate:export:local`, `pnpm e2e:local`.
    - _Requirements: 27.1, 27.2, 27.6, 27.7, 28.1, 28.2_
    - _Design: 4.3.5, 4.3.6_

  - [x] 5.24 Contracts `deriveDecayStage` and `worstDecayStage`
    - Add `packages/contracts/src/decay.ts` (`DECAY_STAGES`, `deriveDecayStage`, `worstDecayStage`, `DECAY_STAGE_TEXT`, `STAINED_HISTORY_NOTE`) and export it from `index.ts`.
    - `packages/contracts/src/decay.test.ts`: the EKG_State to stage table of 4.3.4.1, both IDLE variants give STERILE, the room and ward texts, `worstDecayStage([])` is STERILE and the result ignores input order for a few fixed lists.
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm format:check`.
    - _Requirements: 27.8, 27.9, 27.10, 27.11, 27.15, 27.17a, 27.34_
    - _Design: 4.3.4.1_

  - [x] 5.25 Write property test for Property 42: The Decay_Stage derives only from recorded data and the ward shows the worst Patient stage
    - **Property 42: The Decay_Stage derives only from recorded data and the ward shows the worst Patient stage**
    - File `packages/contracts/src/decay.property.test.ts`; reuse the recorded-data generators of the Property 33 test.
    - **Validates: Requirements 27.8, 27.9, 27.10, 27.17a, 27.34**

  - [x] 5.26 DecayScope and stage texts
    - Add `apps/frontend/src/components/decay/DecayScope.tsx` (sets `data-decay-stage`, `--sc-*` variables and the nested stage theme; `.sc-room`, `.sc-casing`, `.sc-paper` surfaces) and `StageSignPlate.tsx` (h2 sign plate with "ROOM CONDITION: …" or "WARD CONDITION: …", plus "RECORDED HISTORY IS PRESERVED" in STAINED). The Room uses `deriveDecayStage` over the latest terminal Examination, the ward uses `worstDecayStage` of the three Patients, the header and Status_Area follow the view on screen (STERILE on the Awakening_Screen).
    - Announce a stage change of the view on screen once through the announcer of 5.18 ("Ledger room condition: dark"). After an effective reset show STERILE with the history-preserved text; a no-op reset changes nothing.
    - Unit tests `decay-scope.test.tsx`: attribute and text per stage, one announcement per change, no-op reset gives no announcement.
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm check:static`, `pnpm format:check`.
    - _Requirements: 27.8, 27.10, 27.11, 27.15, 27.17a, 27.17b, 28.10, 28.15_
    - _Design: 4.3.3, 4.3.8.1_

  - [x] 5.27 Decay decorations
    - Add `apps/frontend/src/components/decay/decorations/` (`Stains.tsx`, `Smears.tsx`, `Vignette.tsx`, `VentSlats.tsx`), `ToeTag.tsx` (text "FLATLINE RECORDED" in `tagText` on `tag`, string graphic `aria-hidden`, only while FLATLINE), `Stamp.tsx` (Patient-level "FLATLINE RECORDED" and finding-chart stamps naming only the recorded Failure_Class, none for VALID_REJECTION, at least 14 px bold uppercase, at most 4 degrees) and `MorgueDrawerFrame.tsx` around `AutopsyPanel`. Every graphic is SVG or CSS, `aria-hidden="true"`, `pointer-events: none`, placed only in the reserved decor bands per design 4.3.8.2.
    - Unit tests: decorations per stage table, toe tag and stamp texts exposed, decorations hidden from assistive technology, no stamp for VALID_REJECTION.
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm check:static`, `pnpm format:check`.
    - _Requirements: 27.15, 27.16, 27.17, 27.18, 27.19, 27.20, 28.9, 28.15_
    - _Design: 4.3.8.2_

  - [x] 5.28 DIMMING flicker, DARK darkening once per response, reduced motion
    - Add `observeFlatlines` to `apps/frontend/src/state/store.ts` (Newly_Observed_Flatline result ids per response, `pendingDarkening = { patientId, responseSeq }` only for the open Room changing from non-DARK to DARK) and `apps/frontend/src/components/decay/decay-motion.css`: DIMMING keyframes at 0.5 Hz between the declared high and low levels; DARK crossfade of `room`, `casing`, `paper` over 2000 ms linear with DARK text colors applied at once, token consumed once, class removed on `transitionend` or after 2500 ms. Reduced motion: DIMMING stays at the high level, DARK applies at once.
    - Unit tests: one response with several new flatlines darkens once, ward and closed Rooms never get the token, a reload shows DARK at once, reduced motion disables both effects.
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm check:static`, `pnpm format:check`.
    - _Requirements: 27.12, 27.13, 27.14, 28.3, 28.7_
    - _Design: 4.3.1, 4.3.8.3_

  - [x] 5.29 Wire decay into the ward and the Room
    - Wrap the Admissions ward and the Room in `DecayScope`, add the decorations, and extend the Playwright journey with the stage texts ("ROOM CONDITION: DARK" after Execute, "ROOM CONDITION: STAINED" after Recovery, "ROOM CONDITION: STERILE" after Reset) and the ward text.
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm check:static`, `pnpm format:check`, `pnpm --filter frontend build:local`, `pnpm --filter frontend gate:export:local`, `pnpm e2e:local`.
    - _Requirements: 27.8, 27.10, 27.11, 32.4_
    - _Design: 4.3.3, 4.3.8_

  Group 4: bedside EKG (5.30 to 5.33), replacing the 5.4 sweep.

  - [x] 5.30 Beat strip and rhythm clock
    - Add the additive `anomalous: boolean` field to `EkgPoint` in `packages/contracts/src/ekg.ts` (true when a recorded finding for that result has a class other than VALID_REJECTION; Verify Cure points false) and update the EKG input findings to pick `resultId`.
    - Add `apps/frontend/src/lib/ekg/beat-strip.ts`: `buildBeatStrip` (templates NORMAL, WEAK, FLAT, PAUSE; rhythms NONE, REGULAR_60, IRREGULAR_110 with the multiplier rule and mean 545.45 ms, FLAT; RECOVERED history slot; `rateLabel` tagged "atmosphere") and `beatTimes(strip, loopStart)`.
    - Unit tests `beat-strip.test.ts`: one example per EKG_State, PAUSE after each anomalous point, exact ADVERSE mean, beat times only for NORMAL and WEAK. Keep `ekg.property.test.ts` (Property 33) green.
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm format:check`.
    - _Requirements: 29.4, 29.12, 29.13, 29.14, 29.15, 29.16, 29.17_
    - _Design: 4.3.4, 4.3.5.1_

  - [x] 5.31 BedsideEkg pen trace
    - Add `apps/frontend/src/components/ekg/BedsideEkg.tsx` and `use-pen-loop.ts`: one SVG in the CRT glass, loop path drawn twice with two clip rectangles and a 6% erase gap ahead of the pen dot, one `requestAnimationFrame` loop writing through refs (paused while `document.hidden`, cancelled on unmount), "NO PULSE" in `flatline` with the optional 0.5 Hz halo glow, history strip "PRIOR FLATLINE (RECORDED)" in RECOVERED, "LEADS NOT CONNECTED" and no trace in IDLE, static path without clips or pen under reduced motion. Container `role="img"` with `ekgAriaLabel(name, reading)`; visible texts outside the `img` element; no live region of its own.
    - Unit tests `bedside-ekg.test.tsx`: texts and aria-label per state, no trace in IDLE, static rendering under reduced motion.
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm check:static`, `pnpm format:check`.
    - _Requirements: 29.4, 29.11, 29.15, 29.16, 29.17, 29.18, 28.3, 28.5, 28.7_
    - _Design: 4.3.5, 4.3.5.1_

  - [ ]\* 5.32 Write property test for Property 45 (NOT ADOPTED, skip): The bedside EKG beat strip is built only from recorded results
    - **Property 45: The bedside EKG beat strip is built only from recorded results**
    - Optional property. File `apps/frontend/src/lib/ekg/beat-strip.property.test.ts`.
    - **Validates: Requirements 29.4, 29.12, 29.13, 29.14, 29.15, 29.16**

  - [x] 5.33 Replace `EkgMonitor` on cards and in the Room
    - Use `BedsideEkg` as the large monitor in the Room and a mini variant on each Patient card (same strip and pen loop, no history strip, no sound); remove the 5.4 sweep and its tests, keep `card-reading.ts` and `waveform.ts` as inputs. Update the Playwright journey assertions for "NO PULSE" and "LEADS NOT CONNECTED".
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm check:static`, `pnpm format:check`, `pnpm --filter frontend build:local`, `pnpm --filter frontend gate:export:local`, `pnpm e2e:local`.
    - _Requirements: 27.3, 27.5, 28.5, 29.4, 29.11_
    - _Design: 4.3.3, 4.3.5.1_

  Group 5: monitor sound (5.34 to 5.37).

  - [x] 5.34 Sound engine
    - Add `apps/frontend/src/lib/sound/audio-backend.ts` (injected `AudioBackend` port plus a Web Audio adapter, oscillators and gain nodes only, no audio files or `AudioWorklet`), `apps/frontend/src/lib/sound/engine.ts` (`play` discards when disabled or not activated; beat beep 1000 Hz and weak beep 800 Hz, flatline tone 4.0 s, alarm 3 x 150 ms; `MAX_OUTPUT_GAIN = 0.2`, voice gain at most 0.5, no overlapping voices, alarm first and tone 250 ms after it; mute ramps to 0 in 30 ms and stops every source at `t + 0.04 s`) and a recording fake backend under `apps/frontend/src/lib/sound/__fixtures__/`.
    - Unit tests `engine.test.ts` with the fake backend: nothing plays before activation and nothing replays later, gain values only 0 and 0.2, silence by `t + 0.1 s` after mute, alarm then tone order.
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm check:static`, `pnpm format:check`.
    - _Requirements: 27.28a, 27.28b, 27.28c, 27.29, 27.31, 28.13, 28.14_
    - _Design: 4.3.7_

  - [x] 5.35 SoundProvider, activation gating and triggers
    - Add `apps/frontend/src/components/sound/SoundProvider.tsx` (one AudioContext on the first qualifying `pointerdown`, `keydown` other than a modifier, or `touchend`; `activated` only when the context is running; listeners re-attached after a failed `resume()` or an interruption) and `apps/frontend/src/lib/sound/beep-scheduler.ts` (50 ms timer, 200 ms look-ahead over `beatTimes` of the open Room's large trace, skipped while hidden, beeps also under reduced motion). Trigger the flatline tone on a change to FLATLINE or on opening a FLATLINE Room, and the alarm once per response with Newly_Observed_Flatlines from `observeFlatlines`; announce "Alarm: flatline recorded for {Patient} patient" through the announcer whether sound is on or off.
    - Unit tests: activation rules, scheduler timing against a fake clock, one alarm and one announcement per response.
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm check:static`, `pnpm format:check`.
    - _Requirements: 27.28a, 27.28b, 27.28c, 27.31, 28.11, 28.3_
    - _Design: 4.3.7_

  - [x] 5.36 FacilityHeader with Sound_Toggle and persistence
    - Add `apps/frontend/src/components/facility/FacilityHeader.tsx` (`position: sticky; top: 0`, rendered outside `AwakeningGate`, facility name, help link, Sound_Toggle `<button type="button" aria-pressed>` labeled "MONITOR SOUND" with a speaker icon and an `aria-hidden` ON or OFF lamp, secondary key style, stage focus ring) and `apps/frontend/src/lib/sound/sound-pref.ts` (key `sanitarium.sound.v1`, values `"on"` and `"off"`, read and written only in effects, `localStorage` then `sessionStorage` then memory, missing or unknown value gives ON).
    - Unit tests `sound-pref.test.ts` and `facility-header.test.tsx`; extend the Playwright journey to assert the toggle is visible on the Awakening_Screen and its pressed state survives a reload.
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm check:static`, `pnpm format:check`, `pnpm --filter frontend build:local`, `pnpm --filter frontend gate:export:local`, `pnpm e2e:local`.
    - _Requirements: 27.30, 27.32, 27.33, 28.12_
    - _Design: 4.3.3, 4.3.7_

  - [ ]\* 5.37 Write property test for Property 44 (NOT ADOPTED, skip): The sound controller discards events before activation, never exceeds the maximum gain, and mutes within 100 ms
    - **Property 44: The sound controller discards events before activation, never exceeds the maximum gain, and mutes within 100 ms**
    - Optional property. File `apps/frontend/src/lib/sound/engine.property.test.ts`, run against the fake audio backend of 5.34.
    - **Validates: Requirements 27.28a, 27.28c, 27.31, 28.13, 28.14**

  Group 6: re-scoped open tasks in the new look (5.8, 5.9, 5.10, 5.5, 5.6, 5.7, 5.11), then the gate 5.12.

  - [x] 5.8 Watcher (cut line: reduce first)
    - Build the SVG Watcher eye in `apps/frontend/src/components/watcher/Watcher.tsx`, decorative and fixed to a viewport corner of the Room, drawn as a casing or CRT element with stage colors from `--sc-*` (never a state role color). The pupil follows `pointermove` clamped to a radius in `requestAnimationFrame`; `role="img"` with an `aria-label` stating the Patient state; static eye under reduced motion. If time is short, ship a static eye (cut line unchanged: never removed).
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm check:static`, `pnpm format:check`.
    - _Requirements: 27.3, 28.3, 28.5, 36.9_
    - _Design: 4.3.3, 4.3.5, 4.3.10_

  - [x] 5.9 Forensic whispers (cut line: reduce first)
    - Implement whispers in `apps/frontend/src/components/whispers/ForensicWhispers.tsx` as templates over findings (for example `Telemetry lost: "{testName}" returned {status}`), tagged "from findings", ambient text tagged "atmosphere", shown as CRT text (`crtText` and `crtTextMuted` on `crtGlass`) or chart-paper ink in the new look. Extend the Property 33 test to assert every whisper references an existing finding or is tagged decorative. If time is short, reduce to a simple findings summary line (cut line unchanged: never removed).
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm check:static`, `pnpm format:check`.
    - _Requirements: 27.3, 29.5, 36.9_
    - _Design: 4.3.4, 4.3.10_

  - [x] 5.10 Elaborate animation (cut line: reduce first, dropped first)
    - Re-scoped for A-15: the sweep and the crimson pulse are gone (pen trace in 5.31, flicker and darkening in 5.28). This task adds only the optional extras: Framer Motion (`LazyMotion` with `domAnimation`) transitions for step changes and panel reveals, the "NO PULSE" halo glow at 0.5 Hz, and the textured versions of stains, smears, vignette, morgue-drawer frame and toe-tag graphics. Every effect at most 1 Hz and static under reduced motion. Under the cut line of design 4.3.10 these may drop to flat CSS shapes or no animation; the toe tag and stamp texts stay.
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm check:static`, `pnpm format:check`, `pnpm --filter frontend build:local`, `pnpm --filter frontend gate:export:local`.
    - _Requirements: 27.5, 28.6, 28.7, 36.9_
    - _Design: 4.3.5, 4.3.8.3, 4.3.10_

  - [x] 5.5 Responsive layout, keyboard and focus
    - Re-scoped for A-15: apply across the new layout (header, Status_Area, Journey_Step_Bar, StepActionPanel, ResultsOverview, BedsideEkg, decay scopes). Responsive from 360 px to 1920 px with `minmax(0,1fr)` grids, stacked result cards and the collapsed step bar under 600 px, Status_Area never truncated at 360 px. Focus ring 2 px stage `focus` color `#2F5FD0` with 2 px offset on casing, paper and CRT glass (replacing the `#00F5A0` ring), focus-trapped dialogs, keyboard operation of every control including Show details, the folded VALID_REJECTION line and the Sound_Toggle, the disabled primary key still focusable, nothing flashing above 1 Hz, no control in the `crtSheen` band.
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm check:static`, `pnpm format:check`, `pnpm --filter frontend build:local`, `pnpm --filter frontend gate:export:local`, `pnpm e2e:local`.
    - _Requirements: 27.4, 27.25, 27.27, 28.4, 28.6, 28.7_
    - _Design: 4.3.5, 4.3.9_

  - [x] 5.6 Awakening polish
    - Finish the Awakening screen visuals in the STERILE look (casing, CRT readout for the rotating messages, themed capacity notice through the Status_Area, reduced-motion variant) without changing the gate logic. The sticky FacilityHeader with the Sound_Toggle of 5.36 is visible here, and no sound plays before an activation input.
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm check:static`, `pnpm format:check`, `pnpm --filter frontend build:local`, `pnpm --filter frontend gate:export:local`, `pnpm e2e:local`.
    - _Requirements: 21.2, 21.3, 27.30, 27.31, 28.3_
    - _Design: 3.10, 4.3.3, 4.3.7_

  - [x] 5.7 Help page final text
    - Finalize `/help/`: Execution_Mode limitation text for DIRECT_SERVICE_INVOCATION (Req 37.6), "controlled in-process simulation" wording, data handling notice, the statement that a passing Verify Cure covers only the tested payload, a short note that display rhythms and room conditions are derived from recorded results (rhythm numerals are atmosphere, not measured vitals), and how to turn monitor sound off.
    - Phase 4 dependency: the Gemini data-handling notice (Req 16.6) is added to `/help/` by 4.11. Build the deterministic fallback wording first (no Gemini key configured); the AI wording is checked when Phase 4 lands (4.11).
    - Verify: `pnpm typecheck`, `pnpm lint`, `pnpm check:static`, `pnpm format:check`, `pnpm --filter frontend build:local`, `pnpm --filter frontend gate:export:local`.
    - _Requirements: 12.11, 16.6, 18.8, 27.30, 29.17, 37.6_
    - _Design: 3.1, 3.5.1, 4.3.5.1, 4.3.7_

  - [x] 5.11 Accessibility scans in Playwright
    - Add `@axe-core/playwright` scans with `color-contrast` enabled for the idle (STERILE), flatline (DARK) and recovered (STAINED) states, plus an ADVERSE (DIMMING) state with the flicker held at its low level by a test-only CSS override, and for whichever cut-line surfaces were kept. Add keyboard-only journey assertions (step keys, Show details, Sound_Toggle), an assertion that the page holds exactly one `aria-live` region, and the 360 px and 1920 px viewport checks.
    - Phase 4 dependency: the AI labels of 4.11 ("AI GENERATED", "AI NOTE (UNTRUSTED)") do not exist yet when this runs. Scan the deterministic fallback path first ("DETERMINISTIC FALLBACK" labels, no Gemini key); the AI-labeled surfaces are scanned when Phase 4 lands.
    - Verify: `pnpm --filter frontend build:local`, `pnpm --filter frontend gate:export:local`, `pnpm e2e:local`.
    - _Requirements: 28.1, 28.2, 28.4, 28.8, 28.9, 28.10, 27.4, 32.4_
    - _Design: 4.3.6, 4.3.9.4_

  - [x] 5.12 Checkpoint - Phase 5 gate
    - Gate: axe scans clean in all four stages (DIMMING at the low flicker level); the rewritten contrast test passes (all declared pairs, componentwise darkening, 21-step transition); Properties 33 to 38 pass; Properties 42 and 43 pass; the example tests that cover the not-adopted Properties 44 and 45 pass.
    - A-15 checks: export gate and local e2e journey green; exactly one `aria-live` region; `pnpm check:static` passes (banned word, no `dangerouslySetInnerHTML`); no sound before activation and mute within 100 ms covered by the 5.34 tests; never-cut items of design 4.3.10 present; any cut-line reduction recorded in `docs/kiro-evidence/`.
    - Ensure all tests pass, ask the user if questions arise.

- [ ] 4. Phase 4: Gemini integration (D11 to D12)
  - [~] 4.1 Gemini verification script (gate V-4, first task of the phase)
    - Read the real quota page in Google AI Studio for the key, and the SDK README. Write `scripts/verify-gemini.ts` (3 calls) that checks `@google/genai` package usage, structured output config name (`responseSchema` or `responseJsonSchema`), `maxOutputTokens`, `thinkingConfig`, abort support, timeout and the `generateContent` "Legacy" label status.
    - Set `GEMINI_MAX_PER_MINUTE` and `GEMINI_MAX_PER_DAY` below the verified numbers and record date, source and results in `docs/deployment.md`. If abort is unsupported, plan `Promise.race` with a timer.
    - _Requirements: 9.1, 9.9, 38.1_
    - _Design: 3.7.1, gate V-4_

  - [x] 4.2 Redactor
    - Implement the pure idempotent non-mutating `Redactor` (key pattern, email, phone, bearer, JWT-like, `AIza...`, `sk-...`, long hex/base64, `user:pass@`) with branded `Sanitized<T>` types. Apply it to stored stack traces, logs and exports.
    - _Requirements: 16.1, 16.2, 16.8, 15.7_
    - _Design: 4.2_

  - [x] 4.3 Write property test for Property 26: The Redactor removes secret patterns and leaves the original untouched
    - **Property 26: The Redactor removes secret patterns and leaves the original untouched**
    - **Validates: Requirements 10.9, 15.1, 16.1, 16.7**

  - [x] 4.4 Prompt builder
    - Build prompts only from `Sanitized<T>` inputs: fixed system instruction (untrusted-data rule, JSON only, no URLs/methods/headers), `<untrusted_data>` wrapper, 24 KB limit with the `…[TRUNCATED: n bytes omitted]` marker and `_truncated` flag. No tool or function calling configured.
    - _Requirements: 8.1, 10.7, 10.9, 16.2, 16.3, 16.4_
    - _Design: 3.7.2_

  - [x] 4.5 Write property test for Property 27: Prompts contain only sanitized data and stay within the size limit
    - **Property 27: Prompts contain only sanitized data and stay within the size limit**
    - **Validates: Requirements 8.1, 10.7, 16.4**

  - [x] 4.6 GeminiGateway
    - Implement the `GeminiGateway` port and SDK adapter (the only module importing the SDK): model `gemini-2.5-flash`, `responseSchema` with `payloadJson` string, `GEMINI_TIMEOUT_MS` 12 s, 0 retries, `GEMINI_MAX_OUTPUT_TOKENS`, outcome union (`TIMEOUT`, `INVALID_OUTPUT`, `RATE_LIMIT`, `NOT_CONFIGURED`, `TIME_BUDGET`, `PROVIDER_ERROR`). Absent key returns `NOT_CONFIGURED`. Add a scriptable fake gateway for tests.
    - _Requirements: 9.1, 9.3, 9.4, 9.5, 9.6, 9.9_
    - _Design: 3.7.1_

  - [x] 4.7 Wire Gemini into the TestGenerator
    - Apply the time budget rule (`remaining() >= GEMINI_TIMEOUT_MS + EXEC_RESERVE_MS`, else `TIME_BUDGET`), call `GeminiBudget.tryConsume()` before each call (`RATE_LIMIT` on zero rows), run `acceptAiTests`, fall back with the reason category on any failure, record discards, set `genSource` (`AI_GENERATED`, `DETERMINISTIC_FALLBACK` or `MIXED`) on the Examination.
    - _Requirements: 8.1, 8.11, 9.4, 9.5, 9.6, 9.8, 9.10, 10.1, 10.5, 10.6, 38.5_
    - _Design: 3.7.3, 3.7.4_

  - [x] 4.8 Write property test for Property 29: Any model output yields valid test cases or the fallback, and cannot redirect execution
    - **Property 29: Any model output yields valid test cases or the fallback, and cannot redirect execution**
    - **Validates: Requirements 9.4, 10.1, 10.2, 10.3, 10.4**

  - [x] 4.9 Autopsy via Gemini
    - Add the Gemini path to `AutopsyService` with its own deadline `AUTOPSY_MAX_MS` (15 s), no Examination or job lease, Sanitized_Copy evidence, strict `AutopsyReport` Zod validation and 16 KB limit, `TIME_BUDGET` skip when the remaining deadline is below the Gemini timeout, deterministic fallback with the reason on any failure, stored report returned on repeat requests without a Gemini call.
    - _Requirements: 15.1, 15.2, 15.5, 15.10, 15.11, 15.12, 9.8_
    - _Design: 3.7.7_

  - [x] 4.10 Write property test for Property 30: A short remaining budget skips Gemini
    - **Property 30: A short remaining budget skips Gemini**
    - **Validates: Requirements 9.10, 15.10**

  - [x] 4.11 Frontend AI labels and data notice
    - Show generation source per TestCase and for the Examination, fallback reason category (no internals), the discard log, "AI NOTE (UNTRUSTED)" label for `aiNote`, Autopsy source label, and the data-handling notice (Gemini data terms, Req 16.6) on `/help/`.
    - _Requirements: 8.5, 8.11, 9.8, 15.5, 16.6_
    - _Design: 4.3.3_

  - [x] 4.12 Gemini integration tests with a double
    - Jest and Supertest tests using the fake gateway: timeout, 429, malformed JSON, extra keys, extra items, valid output, no key, time budget skip, daily and per-minute exhaustion for both Examination and Autopsy. Confirm the Playwright journey still passes with no key.
    - _Requirements: 9.4, 9.5, 9.6, 9.10, 32.2, 32.6, 38.5_
    - _Design: 8.4_

  - [~] 4.13 Deploy with Gemini enabled and smoke test
    - Set `GEMINI_API_KEY` and verified limits on Render only (never in the repo), run the deployed journey once with Gemini and once with the key unset, confirm the fallback path and the source labels.
    - _Requirements: 9.9, 23.1, 34.3_
    - _Design: 3.2.3_

  - [~] 4.14 Security review (run 2)
    - Run the `security-review` agent over the Gemini gateway, prompt builder, Redactor, acceptance schemas and logs. Record findings and fixes for `docs/kiro-development.md`.
    - _Requirements: 33.3, 33.4, 10.7, 16.1_
    - _Design: 9_

  - [~] 4.15 Checkpoint - Phase 4 gate
    - Gate: V-4 verified first; Properties 26 to 30 pass; fallback still works with no key.
    - Ensure all tests pass, ask the user if questions arise.

- [ ] 6. Phase 6: Docs, Kiro evidence, demo video, submission (D13 to D16)
  - [x] 6.1 README
    - Document install, local run (Docker Postgres, env), build and start commands, environment variables, Prisma migration steps, test commands, the simulation limitation (Req 37.6), the data-handling notice, and links to `docs/`.
    - _Requirements: 1.4, 12.11, 16.6, 37.6_

  - [x] 6.2 LICENSE and `.env.example` verification
    - Confirm the MIT `LICENSE` (assumption; ask the user if another open-source license is wanted) and add a script and CI check that every environment variable read by the Frontend and Backend appears in `.env.example` with placeholder values only.
    - _Requirements: 1.1, 1.2, 1.5, 23.1_

  - [~] 6.3 Complete `docs/deployment.md`
    - Complete: topology, build and start commands, env tables, Prisma migration steps and D-7 outcome, Neon connectivity, CORS, health endpoints, cold-start measurements, V-2 and V-3 results, post-deployment checklist (Req 34.3), behavior after a Render restart (Req 38.7), the limits persistence table of Req 38.19, worst-case exposure after restart (Req 38.23), Gemini limits with source and date, free-tier constraints with the statement that limits can change.
    - _Requirements: 34.1, 34.2, 34.3, 34.7, 34.8, 38.19, 38.23, 26.3, 26.4_

  - [~] 6.4 Export and recovery rehearsal
    - Run a real `pg_dump --format=custom` of the deployed Neon database using the unpooled URL, create a fresh Neon branch or project, run `prisma migrate deploy` and `pg_restore --data-only`, confirm the app works against it. Write the minimal export and recovery procedure and the rehearsal result (date) in `docs/deployment.md`, including the statement that Session data is ephemeral and recovery without a restore yields an empty but working system.
    - Note: the dev machine cannot reach Neon port 5432 (blocked by the VPN), so `pg_dump`, `prisma migrate deploy` and `pg_restore` cannot run from it as-is. Use a path that works (for example the Neon console's tools, a run from CI or Render, or a local run with the VPN off), decided when the task runs.
    - _Requirements: 34.6, 26.5_
    - _Design: 12_

  - [x] 6.5 Operations log and monitoring thresholds
    - Create `docs/operations-log.md` with the weekly check procedure until 2027-01-29 (cold-start load, one full journey and Reset, Neon CU-hours and storage, Render hours and notices, Gemini quota, `migrationHead`), the thresholds of design section 12 (Neon CU-hours above 70% or storage above 600 MB triggers lowering `MAX_ACTIVE_SESSIONS` and manual cleanup), and the first dated entries.
    - _Requirements: 34.4, 34.5_
    - _Design: 12_

  - [~] 6.6 Steering update and `docs/kiro-development.md`
    - Re-review the five steering docs against the final implementation and update them. Write `docs/kiro-development.md` from real usage only: spec workflow, steering (with a concrete influence example each), the three hooks, the two custom agents and the two recorded security review runs. State no MCP or Power use. Record the statement that the project is 100% newly created during the October 30 to December 4, 2026 period. Check that every claimed capability has a committed configuration file.
    - _Requirements: 33.1, 33.2, 33.3, 33.4, 33.5, 33.6, 33.7_

  - [x] 6.7 Devpost project description (draft; app URL, video link and Gemini status TBD)
    - Write the description (stored in `docs/devpost-description.md`) covering the five judging criteria (Potential Impact, Technological Implementation, Design, Innovation/Idea, Presentation), the explanation of Kiro usage, and the sentence that Demo_Lab results are a controlled in-process simulation.
    - Req 35.6 (A-15): present testing of user-provided APIs only as roadmap (P1, behind a flag that defaults to off), never as a shipped feature; apply the same wording in the demo script (6.8).
    - _Requirements: 35.1, 35.3, 35.4, 35.6_

  - [x] 6.8 Demo video script outline (draft; app URL, video link and Gemini status TBD)
    - Write `docs/demo-script.md`: timed outline for a video under 3 minutes (target about 2:30) covering Admission, Baseline, tests, Execute, Flatline, Autopsy, Apply Treatment, Verify Cure, Recovery, the execution-mode label, one line on Kiro usage. Plan to warm the Backend before recording and to keep a retake buffer.
    - _Requirements: 35.2, 35.1, 21.1_

  - [~] 6.9 Final deployed smoke test and post-deployment checklist
    - Run the full Req 34.3 checklist on the final deployment (warm and from a cold state), run the journey on all three Patients, Reset each, run gitleaks on the full history, confirm CI is green on the final commit.
    - _Requirements: 34.3, 1.5, 36.5_

  - [~] 6.10 Record and upload the demo video
    - Record the video following 6.8, confirm its length is under 3 minutes (check the uploaded duration), upload it publicly to YouTube, and put the link in the README and the description. Do this no later than D15 so D16 can absorb a retake.
    - _Requirements: 35.1, 35.2_

  - [~] 6.11 Final submission checklist
    - Verify and tick: the public GitHub repository is accessible while logged out; the open-source license is visible; `.kiro/` is committed (`git ls-files .kiro` shows specs, steering, hooks and agents); public application URL works; YouTube video is public and under 3 minutes; project description and Kiro usage explanation are ready; re-confirm the deadline (2026-12-04 2:00 PM PT) and the new-project eligibility rules from the official Kiroween 2026 Devpost page (Req 35.5); submit on 2026-12-03 if possible, otherwise the morning of 2026-12-04 with nothing else scheduled.
    - Do not start any Phase 7 task before this item is done.
    - _Requirements: 33.6, 35.1, 35.5, 36.3_

  - [~] 6.12 Checkpoint - Phase 6 gate
    - Gate: the checklist of Req 33 to 35 is complete and D-10 re-confirmed.
    - Ensure all tests pass, ask the user if questions arise.

- [ ] 7. Post-P0 (P1), optional: must not start until all P0 tasks and the submission checklist (6.11) are done

  Note: every task in this section is optional (`*`) and not required for submission (Req 36.3, 36.8). P2 work (Ollama or local inference, additional frameworks, load testing, elaborate visuals) is not planned. If external testing ships, Requirements 13.1 to 13.19 ship together behind one flag that defaults to false.
  - [ ]\* 7.1 Decide D-8 with the user
    - Ask whether to ship ExternalHttpExecutor at all given remaining time and third-party target policy. If no, skip 7.2 to 7.7. D-18 is already resolved (never persist external credentials).
    - _Requirements: 13.17, 36.3_

  - [ ]\* 7.2 Egress_Guard
    - Implement `validateTarget` with the ordered pipeline of design 3.6 (https only, no userinfo, no IP literals including legacy numeric forms, exact Set allowlist, A and AAAA resolution with all non-public ranges rejected, pinned address with SNI, no redirects, port and method allowlists).
    - _Requirements: 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 13.10_
    - _Design: 3.6_

  - [ ]\* 7.3 Write property test for Property 39 (P1): Disallowed URLs are never executed
    - **Property 39 (P1): Disallowed URLs are never executed**
    - **Validates: Requirements 13.2, 13.3, 13.4, 13.5, 13.6, 13.10, 32.3.4**

  - [ ]\* 7.4 Write property test for Property 40 (P1): Non-public destinations are rejected and the connection is pinned
    - **Property 40 (P1): Non-public destinations are rejected and the connection is pinned**
    - **Validates: Requirements 13.7, 13.8, 32.3.4**

  - [ ]\* 7.5 ExternalHttpExecutor
    - Add `axios` to the backend (first time), implement the executor with the Egress_Guard, timeout `EXTERNAL_REQUEST_TIMEOUT_MS`, 8 KB streaming response cap, 16 KB request cap, header allowlist, per-Session quota (30 per 24 h), and register it only when the flag is true.
    - _Requirements: 13.1, 13.11, 13.12, 13.13, 13.14, 13.15, 11.7_
    - _Design: 3.6_

  - [ ]\* 7.6 Write property test for Property 41 (P1): Outbound requests are bounded
    - **Property 41 (P1): Outbound requests are bounded**
    - **Validates: Requirements 13.9, 13.11, 13.13**

  - [ ]\* 7.7 External Patient admission behind the flag
    - Implement external Patient creation (fields, Expected_Baseline, size limits, credential redaction and re-entry for replay, per-Session external Patient limit), the single flag `EXTERNAL_TESTING_ENABLED` (default false, rejects admission and skips registration when false), integration tests, and the Egress_Guard integration tests. The flag stays false unless every item of 13.1 to 13.15 and its tests pass.
    - _Requirements: 6.6, 6.8, 6.10, 6.11, 6.12, 6.13, 6.14, 13.16, 13.17, 13.18, 13.19, 32.8_

  - [ ]\* 7.8 History UI
    - List prior Examinations and ExecutionResults per Patient within retention limits, including "BEFORE RESET" entries.
    - _Requirements: 30.1_

  - [ ]\* 7.9 Forensic export
    - Produce a forensic report with Sanitized_Copies including generation source and Execution_Mode per result.
    - _Requirements: 30.2, 30.3_

  - [ ]\* 7.10 OpenAPI import
    - Validate and use an OpenAPI spec for generation, reject invalid or oversized specs, never fetch remote `$ref`.
    - _Requirements: 31.1, 31.2, 31.3_

  - [ ]\* 7.11 Scripted export helper and rehearsal log
    - Add the scripted export helper using the direct Neon string and record the date of the last restore rehearsal.
    - _Requirements: 26.1, 26.2_

  - [ ]\* 7.12 In-process HTTP injection spike (optional, half day max)
    - Time-boxed spike per Appendix F and design 3.5.1; adopt only if all five conditions hold, otherwise record the result and keep direct invocation.
    - _Requirements: 12.1, 12.7_

## Notes

- Critical path: 0.1 -> 0.3 -> 0.4 -> 1.2 -> 1.7 -> 1.11 -> 1.19 -> 1.20 -> 2.1 -> 2.3 -> 2.16 -> 2.17 -> 2.30 -> 2.33 -> 2.34 (D8 hard rule) -> 3.1 -> 3.4 -> 3.6 -> 3.9 -> 3.17 -> 3.19 -> 5.13 -> 5.16 -> 5.19 -> 5.20 -> 5.22 -> 5.23 -> 5.26 -> 5.27 -> 5.28 -> 5.29 -> 5.31 -> 5.33 -> 5.34 -> 5.35 -> 5.36 -> 5.10 (cut line) -> 5.5 -> 5.6 -> 5.11 -> 5.12 -> 4.1 -> 4.6 -> 4.7 -> 4.9 -> 4.10 -> 4.13 -> 4.14 -> 6.9 -> 6.10 -> 6.11.
- Parallel opportunities: frontend work (1.16 to 1.19, 2.27 to 2.31, 5.x) runs beside backend work after contracts (1.3); property tests run beside the next implementation task; docs tasks 6.1, 6.2, 6.3, 6.5 can start as soon as Phase 4 is done.
- Test-writing sub-tasks are NOT optional in this plan because Req 32 is P0. Only Phase 7 (P1) tasks and the not-adopted A-15 property tasks 5.32 and 5.37 (Properties 45 and 44, NOT ADOPTED, skip) carry `*`; the implementation tasks they cover ship with example and table unit tests. Tasks 5.14 and 5.25 (Properties 43 and 42, approved 2026-11-22) are required.
- A-15 schedule: 5.21 records the mock in `docs/handoff.md` for later user review (not in the graph, like every checkpoint); it does not block, and waves 32 onward do not wait for it. The decay, bedside EKG and sound groups run in that order (waves 32 to 41), then the re-scoped tasks (waves 42 to 46). Phase 4 waves moved from 29-35 to 47-53, Phase 6 from 36-40 to 54-58, Phase 7 from 41-44 to 59-62.
- Several tasks edit shared files (`app.module.ts`, `docs/deployment.md`); each module registers itself through its own Nest module file, so conflicts are limited to one import line. Wave placement separates tasks that edit the same service logic.
- Waves are phase-ordered by design: a wave never contains tasks from a later phase than its checkpoint allows, except the early docs tasks noted above.
- Each task references requirement clauses for traceability. Checkpoints enforce the gate conditions of design section 13.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["0.1", "0.8", "0.9", "0.10"] },
    { "id": 1, "tasks": ["0.2", "0.3", "0.5", "0.7"] },
    { "id": 2, "tasks": ["0.4", "0.6"] },
    { "id": 3, "tasks": ["1.1", "1.2", "1.3", "1.4"] },
    { "id": 4, "tasks": ["1.5", "1.8", "1.9", "1.16"] },
    { "id": 5, "tasks": ["1.6", "1.7", "1.10", "1.17"] },
    { "id": 6, "tasks": ["1.11", "1.18"] },
    { "id": 7, "tasks": ["1.12", "1.13", "1.14", "1.15", "1.19"] },
    { "id": 8, "tasks": ["1.20"] },
    { "id": 9, "tasks": ["1.21"] },
    { "id": 10, "tasks": ["2.1", "2.6", "2.10"] },
    { "id": 11, "tasks": ["2.2", "2.3", "2.7", "2.11", "2.12"] },
    { "id": 12, "tasks": ["2.4", "2.5", "2.8", "2.9", "2.13", "2.14", "2.15"] },
    { "id": 13, "tasks": ["2.16"] },
    { "id": 14, "tasks": ["2.17", "2.21", "2.23", "2.27"] },
    {
      "id": 15,
      "tasks": ["2.18", "2.19", "2.20", "2.22", "2.24", "2.25", "2.26", "2.28", "2.29"]
    },
    { "id": 16, "tasks": ["2.30", "2.32"] },
    { "id": 17, "tasks": ["2.31", "2.33"] },
    { "id": 18, "tasks": ["2.34"] },
    { "id": 19, "tasks": ["3.1", "3.8", "3.10"] },
    { "id": 20, "tasks": ["3.2", "3.3", "3.4", "3.7", "3.11", "3.12", "3.13"] },
    { "id": 21, "tasks": ["3.5", "3.6", "3.14"] },
    { "id": 22, "tasks": ["3.9", "3.15", "3.16"] },
    { "id": 23, "tasks": ["3.17", "3.18"] },
    { "id": 24, "tasks": ["3.19"] },
    { "id": 25, "tasks": ["5.1", "5.2"] },
    { "id": 26, "tasks": ["5.3", "5.4"] },
    { "id": 27, "tasks": ["5.13", "5.18"] },
    { "id": 28, "tasks": ["5.14", "5.15", "5.17"] },
    { "id": 29, "tasks": ["5.16"] },
    { "id": 30, "tasks": ["5.19"] },
    { "id": 31, "tasks": ["5.20"] },
    { "id": 32, "tasks": ["5.22", "5.24"] },
    { "id": 33, "tasks": ["5.23", "5.25"] },
    { "id": 34, "tasks": ["5.26"] },
    { "id": 35, "tasks": ["5.27"] },
    { "id": 36, "tasks": ["5.28"] },
    { "id": 37, "tasks": ["5.29", "5.30"] },
    { "id": 38, "tasks": ["5.31", "5.32"] },
    { "id": 39, "tasks": ["5.33", "5.34"] },
    { "id": 40, "tasks": ["5.35"] },
    { "id": 41, "tasks": ["5.36"] },
    { "id": 42, "tasks": ["5.37", "5.8", "5.9"] },
    { "id": 43, "tasks": ["5.10"] },
    { "id": 44, "tasks": ["5.5"] },
    { "id": 45, "tasks": ["5.6", "5.7"] },
    { "id": 46, "tasks": ["5.11"] },
    { "id": 47, "tasks": ["4.1", "4.2"] },
    { "id": 48, "tasks": ["4.3", "4.4", "4.6"] },
    { "id": 49, "tasks": ["4.5", "4.7"] },
    { "id": 50, "tasks": ["4.8", "4.9", "4.11"] },
    { "id": 51, "tasks": ["4.10", "4.12"] },
    { "id": 52, "tasks": ["4.13"] },
    { "id": 53, "tasks": ["4.14"] },
    { "id": 54, "tasks": ["6.1", "6.2", "6.3", "6.5"] },
    { "id": 55, "tasks": ["6.4", "6.6"] },
    { "id": 56, "tasks": ["6.7", "6.8", "6.9"] },
    { "id": 57, "tasks": ["6.10"] },
    { "id": 58, "tasks": ["6.11"] },
    { "id": 59, "tasks": ["7.1"] },
    { "id": 60, "tasks": ["7.2", "7.8", "7.9", "7.10", "7.11", "7.12"] },
    { "id": 61, "tasks": ["7.3", "7.4", "7.5"] },
    { "id": 62, "tasks": ["7.6", "7.7"] }
  ]
}
```
