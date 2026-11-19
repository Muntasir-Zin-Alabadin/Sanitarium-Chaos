---
inclusion: always
---

# Product: Sanitarium Chaos

Source of truth: `.kiro/specs/sanitarium-chaos/requirements.md`. It wins over design.md where they differ (amendments A-1 to A-14 and clean-ups C-1 to C-5 are applied in requirements.md). Decisions D-1 to D-19 are all resolved. D-8 (ExternalHttpExecutor) and D-18 (never persist external credentials) are deferred to P1.

## Vision

AI-assisted API resilience testing and forensic remediation, presented as a fictional haunted medical research facility. The product investigates an API incident, recommends a treatment, and verifies recovery.

## Metaphor mapping

| Term        | Meaning in the product                                                                                                              |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Patient     | An API endpoint under test. In P0 always one of three seeded Demo_Lab Patients.                                                     |
| Admission   | Selecting (opening) a seeded Patient. Frontend state only. Creates no Patient record, persists no selection.                        |
| Examination | One synchronous request: Baseline, test generation, execution, classification (90 s cap). Idempotent by (Session, clientRequestId). |
| Flatline    | A simulated unexpected server error (UNEXPECTED_CRASH). Never kills the Backend process.                                            |
| Autopsy     | Separate request that produces a report for one finding (own 15 s cap, outside the Examination cap).                                |
| Treatment   | A simulated patch that changes the Patient's Treatment_State.                                                                       |
| Verify Cure | Replays the stored Original_Payload plus a valid baseline, then asserts.                                                            |

## P0 journey and scope

Admission, Baseline, Generate Tests, Execute, Flatline, Autopsy, Apply Treatment, Verify Cure, Recovery.

- Three Demo_Lab Patients: Authentication/Login, Ledger/Transfer, Profile/Update.
- Exactly three seeded records per Session. Users cannot delete them. Reset restores state and keeps the record.
- One Primary_Vulnerability and one treatment per Patient. A treatment resolves only that weakness.
- Other findings show "NOT COVERED BY THIS TREATMENT". Verify Cure on a non-primary finding returns NOT_COVERED and never PASS.
- Never claim an endpoint is secure. A PASS covers only the tested payload.
- Generate Tests and Execute are phases of one request, not separate user actions.
- All Demo_Lab data is synthetic and flagged as synthetic.

## Priorities

| Tier | Items                                                                                                                                                                                      |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P0   | Requirements 1-12, 14-25, 27-29, 32-38 (minus `[P1]` criteria). Includes minimal export/recovery docs (34.6).                                                                              |
| P1   | ExternalHttpExecutor, Egress_Guard, external Patients, history UI, forensic export, OpenAPI import, extended export. One flag, default off.                                                |
| P2   | Ollama or local inference, extra frameworks, concurrent load testing as a feature, elaborate visual effects. (The V-3 capacity check of the deployed Backend is a P0 gate, not this item.) |

- Do not start P1 or P2 work while any P0 requirement or the submission checklist is incomplete.
- No Ollama in the MVP. No Axios in the Backend in P0.
- Order: deployed walking skeleton first, then the full Demo_Lab journey, deterministic fallbacks before Gemini.

## Honesty rules

- Label every result by its recorded Execution_Mode, never by config or assumption. This includes the before and after evidence of every Verify Cure attempt.
  - DIRECT_SERVICE_INVOCATION (the only P0 mode): "CONTROLLED IN-PROCESS SIMULATION"
  - IN_PROCESS_HTTP_INJECTION (post-P0 only): "IN-PROCESS HTTP INJECTION (NO NETWORK)"
  - EXTERNAL_HTTP (P1 only): "EXTERNAL HTTP REQUEST"
  - missing or unknown: "EXECUTION MODE UNKNOWN", with no simulation or network claim
- Never use the word "real" in any Frontend string (UI, notices, `/help/` page). A CI check fails on it. Write the Req 17.5 meaning as "simulated patch; no developer source file is edited", and the Req 37.6 limitation as "the HTTP server, routing, ... are not exercised". Req 37.8 only bans "real" for Demo_Lab results; the all-strings ban is a stricter project rule. If the post-P0 IN_PROCESS_HTTP_INJECTION help text is ever added, write "the network socket" instead of the Req 37.6 phrase "real socket".
- Test and Autopsy sources show "AI GENERATED" or "DETERMINISTIC FALLBACK".
- Apply Treatment is a simulated patch inside the controlled Demo_Lab. It edits no source file.
- Do not claim the Demo_Lab exercised the HTTP server, routing, DTO validation pipes, guards, interceptors, exception filters, TLS or the Render platform (Req 12.7, 37.6).
- UNEXPECTED_CRASH is "unhandled server error observed", not "vulnerability". Use "potential" for POTENTIAL_SECURITY_ISSUE.
- Never claim Kiro capabilities (MCP, Powers, hooks, agents) that are not committed.

## Hackathon facts

- Kiroween 2026, Costume Contest category.
- Deadline: 2026-12-04, 2:00 PM PT (user-confirmed from Devpost; re-confirm before submitting).
- The project must be 100% newly created during Oct 30 to Dec 4, 2026 (D-10). Incorporate no pre-existing project-specific implementation.
- Judging runs through 2027-01-29. The deployment must stay up at zero cost (weekly checks).
- Submission: public app URL, public repo, open-source license (MIT, user-approved), committed `.kiro/`, public YouTube demo video under 3 minutes showing Admission through Recovery, project description (five judging criteria), Kiro usage explanation.
- The project description says Demo_Lab results are a "controlled in-process simulation" (Req 35.4).

## Scope cut line (Req 27.3, 36.9)

The Watcher, forensic whispers and elaborate animation are scheduled last. If time is short, reduce them first, in this order:

1. Watcher: may become a static eye. It is not removed.
2. Forensic whispers: may become a simple findings summary line. They are not removed.
3. Elaborate animation: may be dropped.

Do not cut or remove any other P0 requirement.
