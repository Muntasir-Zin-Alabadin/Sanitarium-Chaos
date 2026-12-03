# Devpost project description (draft)

Status: draft for task 6.7. Items marked "TBD (needs user)" must be filled in or confirmed before submission.

| Item                             | Value            |
| -------------------------------- | ---------------- |
| Category                         | Costume Contest  |
| Public app URL (checked working) | TBD (needs user) |
| Public repository                | TBD (needs user) |
| Demo video (YouTube, under 3:00) | TBD (needs user) |
| Gemini enabled on the deployment | TBD (needs user) |
| License                          | MIT              |

## Elevator pitch

Sanitarium Chaos is an API resilience testing tool dressed as a haunted 1980s hospital. Each API endpoint is a Patient. The tool examines it with adversarial inputs, records a flatline when the endpoint throws an unhandled server error, performs an autopsy, applies a simulated patch, and verifies the cure by replaying the exact payload that broke it.

## What it does

The submitted release ships one guided journey on three seeded Demo_Lab Patients: Authentication/Login, Ledger/Transfer and Profile/Update. Each Patient has exactly one primary weakness and one matching treatment.

1. Admission: open a Patient from the Admissions ward.
2. Examination: one request runs a valid baseline, generates 8 to 10 tests in nine categories (null values, type mismatch, boundary values, mass assignment and others), executes them and classifies each result with a deterministic rule table.
3. Flatline: an unhandled server error shows as a flat trace and "NO PULSE" on the bedside EKG, a toe tag reading "FLATLINE RECORDED", and the room going dark.
4. Autopsy: a report for one finding, with the deterministic observation and the AI interpretation in separate blocks, plus copyable before and after code.
5. Apply Treatment: a simulated patch inside the controlled Demo_Lab. No developer source file is edited, and the patch resolves only the one weakness it names.
6. Verify Cure: replays the stored payload that caused the finding plus a valid baseline request, then shows a before and after comparison with an assertion table. A PASS covers only the tested payload.
7. Recovery: the EKG returns to a steady rhythm with a "PRIOR FLATLINE (RECORDED)" history strip, and the room light returns with its stains preserved.

Demo_Lab results are a controlled in-process simulation. Every result carries the label "CONTROLLED IN-PROCESS SIMULATION". The Demo_Lab does not exercise the HTTP server, routing, validation pipes, guards, interceptors, exception filters or TLS. Findings are stated carefully: a crash is an "unhandled server error observed", a security finding is a "potential security issue", and no endpoint is ever called secure.

## Judging criteria

### Potential Impact

Most teams test the happy path and learn about null passwords, negative transfer amounts and privileged keys from production logs. Sanitarium Chaos turns that work into a short loop of examine, explain, treat and prove. The proof is a replay of the exact payload that failed. The three seeded Patients cover common weakness patterns: a crash on a null value, a business-rule gap on a negative amount, and mass assignment of a privileged key.

Roadmap (not in the submitted release): testing of a user-provided API through an ExternalHttpExecutor and an Egress_Guard (https only, exact hostname allowlist, resolved IP checks, no redirects). This is planned P1 work behind one flag that is off by default, and it is not available in the submitted release.

### Technological Implementation

- pnpm monorepo in TypeScript strict mode: a shared `@sanitarium/contracts` package (Zod schemas and pure functions used by both apps), a NestJS backend with Prisma on Neon Postgres, and a Next.js static-export frontend.
- The classifier, the EKG state, the decay stage and the journey step are pure functions computed only from recorded results. The UI never shows a state the data does not support.
- Gemini generates tests and autopsy interpretations behind a deterministic fallback. Model output is validated with strict Zod schemas, prompts carry only redacted data inside `<untrusted_data>` tags, and expected outcomes come from fixed rules, never from the model. Any Gemini failure produces the fallback with a reason (timeout, invalid output, rate limit, not configured, time budget, provider error), never an HTTP error.
- Restart-safe limits live in the database: slot leases with owner tokens and database-time expiry, transaction-scoped advisory locks, idempotent Examination requests, per-Session execution quotas and Gemini quota counters.
- Sessions use a 256-bit browser-generated token. The backend stores only its SHA-256 hash, and every query is scoped by Session.
- Tests: Jest unit tests, fast-check property tests tied to numbered correctness properties in the design, integration tests on PostgreSQL 16 in Docker, a Playwright journey and axe accessibility checks.
- Hosting: Render Free (static site and web service) and Neon Free. The awakening screen handles the cold start of a sleeping backend.

### Design

The look is a clean hospital that decays, styled as a 1980s hospital terminal: beige plastic casings, dark CRT screens, maroon keys for primary actions and off-white chart paper.

- Bedside EKG: a pen trace on CRT glass. Each beat comes from a recorded result (2xx normal, 4xx weak, other statuses flat). Fixed display rhythms show stable, adverse and flatline states, and the rate numbers are tagged "atmosphere" because they are not measured vitals.
- Decay stages: STERILE, STAINED, DIMMING and DARK. The stage follows the latest Examination, and only a newly observed flatline triggers the 2 s crossfade to DARK.
- Sound: Web Audio synthesized beeps, a flatline tone and an alarm, with no audio files. A "MONITOR SOUND" toggle sits in the header, and every sound has a text equivalent.
- Journey step bar: "Step 3 of 7: Crash found" plus one primary key and one summary sentence per step, so a first-time user always knows the next action.
- Gore stays stylized and honest: smears, stains, a morgue-drawer Autopsy frame and red-ink stamps appear only when the recorded state matches.
- Accessibility: never color alone, keyboard operable, one polite live region, reduced-motion support, nothing flashing above 1 Hz, and contrast checked in CI for every stage color pair.

### Innovation/Idea

The hospital metaphor maps onto the testing workflow: Patient, Examination, Flatline, Autopsy, Treatment, Verify Cure. The haunted atmosphere is driven by data. The room darkens only because a recorded result says so. Recovery leaves the stains, because the history is preserved. The horror costume carries the testing story instead of covering it.

### Presentation

The demo video follows one Patient from Admission to Recovery in under three minutes. The `/help/` page explains the simulation and its limits. The README, `docs/deployment.md` and the spec in `.kiro/specs/sanitarium-chaos/` document setup, operations and the design decisions.

## How Kiro was used

Final wording comes from `docs/kiro-development.md` (task 6.6). Only capabilities with a committed configuration are listed.

- Spec-driven development: `.kiro/specs/sanitarium-chaos/` holds requirements, design (with numbered correctness properties) and the task plan. Each adopted P0 property has exactly one property test.
- Steering: five files in `.kiro/steering/` (product, tech, security, testing, ui-ux). For example, the honesty rules set the execution-mode labels and the ban on the word "real" in UI strings, which a CI check enforces.
- Hooks: three committed hooks in `.kiro/hooks/` run lint and related tests on backend saves, contracts tests plus the frontend typecheck on contracts changes, and `prisma validate` plus `prisma format --check` on schema changes.
- Custom agents: two are committed in `.kiro/agents/`. `security-review` is read-only; it was run once on the code, its findings were fixed, and the evidence is in `docs/kiro-evidence/security-review-run-1.md`. `qa-journey` is committed and available for drafting Playwright steps; it has not been run.
- MCP: a `fetch` MCP server is configured in `.kiro/settings/mcp.json` and was used only for small lookups (npm name availability). It is not a core part of the build.

The project was created during the Kiroween 2026 submission period (October 30 to December 4, 2026).
