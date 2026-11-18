---
inclusion: always
---

# Testing rules

## Layers and tooling

| Layer         | Tooling                                                                                                                                                |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Unit          | Jest                                                                                                                                                   |
| Property      | fast-check inside Jest, `numRuns: 100`, print seed and counterexample on failure                                                                       |
| Integration   | Jest + Supertest against real PostgreSQL 16 in Docker (`postgres:16` service in CI), migrated with `prisma migrate deploy`, schema reset per test file |
| End to end    | Playwright on the local stack: backend with no `GEMINI_API_KEY`, exported frontend served from `out/`                                                  |
| Accessibility | `@axe-core/playwright` on idle, flatline and recovered states, plus a contrast unit test                                                               |
| Static checks | ESLint, TypeScript strict, gitleaks, dependency checks                                                                                                 |

Rejected: SQLite or pg-mem (no advisory locks, partial indexes, `FOR UPDATE`), a Neon branch in CI.

## Conventions

- Each correctness property in design.md section 6 (Properties 1 to 41) is exactly one test. "Property N" always means the design.md number, not the item number in the Req 32.3 list. Place this above it:
  `// Feature: sanitarium-chaos, Property N: <title>`
  `// **Validates: Requirements X.Y, ...**`
- Implement only numbered properties. To add a property, ask first and add it to design.md.
- Run count: `numRuns: 100` by default (Req 32.7 prints seed and counterexample). Only database concurrency properties may use a smaller `numRuns`, stated in the test with a one-line reason.
- Tests ship with the code they validate, in the same change.
- Property tests and integration tests are NOT optional in P0.
- Smart generators: constrain to the real input space. Do not mock to make tests pass.
- Do not use live Gemini in tests. Inject a scriptable fake gateway through Nest DI (timeout, 429, malformed JSON, extra keys, valid output).
- Tests may reveal code bugs. Do not assume the code is right. Do not change acceptance criteria without the user.
- Property 39-41 (Egress_Guard) are P1 only.

## Concurrency and restart rules

- Simulated restart: create a fresh Global_Limiter or Nest testing module against the same database. Only the in-memory request window resets. Counters, leases and the session budget persist.
- Use a fake clock only for process timers in pipeline tests (deadlines, renewal ticks, Gemini timeout, abort times). Expiry and reclaim follow database time, so lease tests use short configured TTLs against real PostgreSQL, never a mocked `now()`.
- Model-based sequences against an in-memory model use 100 runs.
- Lease drills: over-cap Examination aborted and released, renewing lease survives past TTL, non-renewed lease reclaimed by database time, former owner cannot renew, concurrent acquires never exceed the limit.
- Job-slot drill (Req 38.4): with job slots full, `POST /examinations` returns 503 + `Retry-After`, the Examination lease is released and no `RUNNING` row remains.
- Idempotency (Req 7.13): a repeated `clientRequestId` returns 200 (terminal) or 202 (`RUNNING`) and creates no second Examination.
- Restart drill: a RUNNING Examination becomes INTERRUPTED after the TTL.

## Table-driven seed test

27 payloads (3 Patients x 9 categories) x 2 states (VULNERABLE, TREATED) against the result table in design 3.5.6. Also assert:

- each seed has all nine `contract` and `fallbackPayloads` keys and exactly one `primaryVulnerability` rule
- baseline matches Expected_Baseline for every seed

## Required static checks (CI fails on any)

- no `dangerouslySetInnerHTML`
- no session-level advisory locks (grep `pg_advisory_lock(` and `pg_try_advisory_lock(` without `xact`)
- no `axios` in the backend in P0
- `NEXT_PUBLIC_` name check (only `NEXT_PUBLIC_API_BASE_URL`)
- no word "real" in Frontend strings, including notices and the `/help/` page (Req 37.8)
- secret scan (gitleaks)

## Playwright journey

Admission, Baseline, tests labeled "DETERMINISTIC FALLBACK", Execute, Flatline visible as text, Autopsy, Apply Treatment, Verify Cure PASS with before/after, Recovery. Add a separate assertion that the valid baseline still succeeds after treatment. Run with `EXTERNAL_TESTING_ENABLED=false`. The deployed smoke check is manual (Req 34.3).

## Phase gates (design section 13)

| Phase | Gate                                                                                              |
| ----- | ------------------------------------------------------------------------------------------------- |
| 0     | Export build passes. V-1 and V-6 recorded.                                                        |
| 1     | Post-deploy checklist minus the journey passes on Render. Cross-origin works.                     |
| 2     | Properties 1-15 pass. Local Playwright journey passes. Deployed journey works with no Gemini key. |
| 3     | Lease and restart integration tests pass. V-3 load check. Properties 16-25, 31, 32 pass.          |
| 4     | V-4 verified first. Properties 26-30 pass. Fallback still works with no key.                      |
| 5     | axe clean, contrast test passes, Properties 33-38 pass.                                           |
| 6     | Requirements 33 to 35 checklist done.                                                             |

## Kiro usage

- Hooks expected:
  1. save in `apps/backend/src/**/*.ts` runs lint plus `jest --findRelatedTests`
  2. save in `packages/contracts/**` runs contracts tests plus the frontend typecheck
  3. change of `prisma/schema.prisma` runs `prisma validate` and `prisma format --check`
- Custom agents as testing aids: `security-review` (uses security.md checklist) and `qa-journey` (drafts and runs Playwright steps).
- Record genuine Kiro usage examples (what influenced which code or spec) in `docs/kiro-evidence/` notes as they happen. Task 6.6 compiles them into `docs/kiro-development.md`.
- Claim a hook or agent only after its configuration file is committed (Req 33.3, 33.5).
- Never claim MCP servers or Powers that are not configured and committed.
