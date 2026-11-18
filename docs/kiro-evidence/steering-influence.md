# Steering influence (task 0.8)

Date: 2026-11-18. Evidence note for task 6.6. Source of truth: `.kiro/specs/sanitarium-chaos/requirements.md`.

This note records which steering rule shaped which spec decision or which upcoming task it constrains. Apart from tech.md naming the toolchain that is already scaffolded, the steering files have not yet influenced any committed code. Code has barely started.

## Rule to decision

| Steering rule                                                                                        | File                             | Spec decision or upcoming task it constrains                                                             |
| ---------------------------------------------------------------------------------------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Label results by recorded Execution_Mode; unknown mode gets "EXECUTION MODE UNKNOWN"                 | product.md                       | Label map in `packages/contracts`, results table and Verify Cure before/after evidence                   |
| No word "real" in any Frontend string (stricter than Req 37.8)                                       | product.md, ui-ux.md, testing.md | CI string check; `/help/` limitation text uses "are not exercised" and "the network socket"              |
| Cut line: Watcher and forensic whispers reduced, never removed; elaborate animation may be dropped   | product.md, ui-ux.md             | Req 27.3 / 36.9 planning of the late UI tasks                                                            |
| Toolchain: pnpm 10.34.9, Node >=22.12, TypeScript 6.0.x, NestJS 11, Next.js 16 / React 19, Jest 30   | tech.md                          | Matches the scaffolded monorepo; Prisma, Zod, MUI and others get versions only when a task installs them |
| Database `now()` for every persisted time decision; process timers only for in-flight work           | tech.md, security.md, testing.md | Session expiry, leases, Gemini windows, creation budget; lease tests use short TTLs on real PostgreSQL   |
| Job-slot rejection: 503 + `Retry-After`, Examination lease released, no `RUNNING` row (Req 38.4)     | tech.md, security.md, testing.md | Examination pipeline and the job-slot integration drill                                                  |
| Idempotent `POST /examinations` by (Session, clientRequestId), 200 terminal / 202 RUNNING (Req 7.13) | tech.md, testing.md, ui-ux.md    | Unique constraint, controller, Frontend re-send and polling (1.5 s, max 150 s)                           |
| Error statuses only 400, 401, 404, 409, 413, 429, 503 (Req 20.5)                                     | tech.md, security.md             | Global exception filter; design 7's 500 case left as an open item                                        |
| Token: 256-bit Web Crypto, base64url 43 chars, header only, store SHA-256 hex hash, log 8 hex chars  | security.md                      | Session_Service, logger redaction, gitleaks token pattern                                                |
| Property tests: one test per design.md Property N, `numRuns: 100`, seed and counterexample printed   | testing.md                       | All property-test tasks; only DB concurrency properties may lower `numRuns`, with a stated reason        |
| Gemini failure is never an HTTP error; six fallback reason categories                                | tech.md, security.md, ui-ux.md   | Gemini gateway, fallback generator, reason display                                                       |
| Timing and limit numbers (EXAM 90 s, JOB 60 s, TTL 120 s, Frontend 105 s, 4 KB, 800 MB, 200, 10/min) | tech.md, security.md             | Startup config validation and limiter tasks                                                              |

## Contradictions found and fixed

The review ran over several sessions. Items 1 to 7 were aligned in earlier sessions; the list states what the steering now says, checked against requirements.md on 2026-11-18.

1. Execution_Mode wording: the four mode labels match requirements, including "EXECUTION MODE UNKNOWN" with no simulation or network claim, and they apply to Verify Cure before/after evidence.
2. "Real" rule: Req 37.8 covers Demo_Lab results only. The all-strings ban is marked as a stricter project rule, with replacement wording for Req 17.5 and 37.6 text.
3. Token handling: 256 bits, base64url 43 characters, the validation regex, header-only transport, lowercase hex SHA-256 storage, 400 for a malformed token.
4. DB-time rule: database `now()` for every persisted time decision; process timers only bound in-flight work. Test rules match (no mocked `now()` for lease expiry).
5. Property test conventions: "Property N" means the design.md number (1 to 41), not the Req 32.3 list position. `numRuns: 100` is the default, with a narrow exception for DB concurrency properties.
6. Job-slot rejection (Req 38.4) and Examination idempotency (Req 7.13) are stated in tech.md, security.md, testing.md and ui-ux.md.
7. Cut line: the Watcher and forensic whispers are reduced, never removed; only elaborate animation may be dropped (Req 27.3, 36.9).
8. Toolchain (fixed 2026-11-18): tech.md said "Node 22" and listed Prisma 7 and MUI as stack parts. It now names the scaffolded versions and marks Prisma, Zod, MUI and the other libraries as not installed yet.
9. Error status set (noted 2026-11-18): design 7 maps an unexpected pipeline exception to a 500 envelope, which is outside Req 20.5. It is recorded as an open item in tech.md and the security.md checklist, not resolved in steering.
