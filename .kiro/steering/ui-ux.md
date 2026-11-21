---
inclusion: always
---

# UI/UX rules

## Visual direction

A fictional medical research facility: clinical panels, monitors, patient charts. Not a generic cyberpunk dashboard. Animated SVG with Framer Motion (use `LazyMotion` with `domAnimation`) or CSS.

## Hospital details

Approved 2026-11-21.

- Monitor-style monospace numerals with tabular figures (`font-variant-numeric: tabular-nums`) for latency, status codes, counts and vitals.
- A faint EKG grid behind panels, using token `grid`. Static, no animation.
- Patient cards look like clipboard charts. Each card has a wristband-style ID tag with the Patient name and short id. The tag is text, not an image.
- Section headings look like ward signs, for example "WARD C, ADMISSIONS", in `accent`. Ward sign text uses heading elements (h1 to h3) so screen readers announce it.
- Teal `accent` never conveys state. State still uses icon plus text plus color.
- These details are atmosphere. They follow the cut line and may be simplified under "Elaborate animation" pressure, but never at the cost of accessibility or honest labels.
- New example copy for these details must not use the word "real".

## Tokens (use the theme, no ad-hoc hex values)

| Token     | Value     | Use                      |
| --------- | --------- | ------------------------ |
| bg        | `#07080A` | page background          |
| panel     | `#0D1015` | clinical panels          |
| healthy   | `#00F5A0` | healthy, primary actions |
| adverse   | `#FFB020` | warnings                 |
| flatline  | `#FF1E42` | crash, errors            |
| text      | `#E6EDF3` | primary text             |
| textMuted | `#9BA7B4` | secondary text           |
| border    | `#1E2530` | dividers                 |
| onHealthy | `#07080A` | text on green buttons    |
| accent | `#2EC4D6` | cold clinical teal (hue 186): headings, ward signs, chart labels, decorative frames only, never a state (9.5:1 on bg, 9.1:1 on panel) |
| grid | `#14201C` | EKG grid lines behind panels, decorative only (1.2:1 on bg, 1.1:1 on panel; exempt from the 3:1 non-text rule) |

Contrast: text 4.5:1, large text 3:1, non-text and waveform strokes 3:1. Crimson is close to the limit (about 5:1 on bg or panel). Do not use it for body text under 14 px and never on a lighter surface. A CI contrast test checks declared foreground, background and size pairs.

`accent` is hue 186 against hue 159 for `healthy`, so the two read as different colors. It never means healthy, adverse or flatline; those three tokens keep that job. `grid` carries no information, so the 3:1 non-text rule does not apply to it. It must not lower text contrast: text sits on `panel`, and the grid stays behind or outside text areas, or below 0.5 opacity where it passes under text.

## Accessibility

- Never color alone. Class chips and PASS/FAIL use icon plus text plus color.
- Everything is keyboard operable. Visible focus ring: 2 px `#00F5A0`, 2 px offset. Dialogs trap focus.
- EKG and Watcher: `role="img"` with an `aria-label` stating the Patient state (for example "Ledger patient: flatline recorded").
- Exactly one `aria-live="polite"` region for state changes.
- `prefers-reduced-motion`: replace the EKG sweep, pulse and Watcher tracking with static versions. The text states stay.
- Nothing flashes above 1 Hz (crimson pulse also at most 1 Hz). Avoid animation faster than 1 Hz during waits. This design rule is stricter than the Req 28.6 ceiling of three flashes per second.
- Responsive from 360 px to 1920 px. Primary content never scrolls horizontally. Use `minmax(0,1fr)` grids. Tables become stacked cards under 600 px.

## Telemetry fidelity

`deriveEkgState` (in `packages/contracts`) is pure and uses only recorded results, findings, verifications and treatment epochs.

Conditions are evaluated in this order (design 4.3.4):

| Order | State | Text |
| --- | --- | --- |
| 1 | IDLE | "NO TELEMETRY RECORDED" (no ExecutionResults; no waveform activity, no fake motion). Reset newer than all results: "RESET, NO NEW TELEMETRY" |
| 2 | RECOVERED | "CURE VERIFIED FOR THE TESTED PAYLOAD" (latest verification after the latest flatline is PASS) |
| 3 | FLATLINE | "FLATLINE RECORDED" |
| 4 | ADVERSE | "ANOMALIES RECORDED" |
| 5 | STABLE | "NO ANOMALIES IN LAST EXAMINATION" |

- Waveform points come from the ordered recorded results (2xx pulse, 4xx small notch, 5xx flat line).
- Whispers are templates over recorded findings, tagged "from findings". Ambient text is tagged "atmosphere" or decorative.
- No polling after a terminal response. Poll `GET /examinations/:id` only while an observed Examination is RUNNING (after a 202, a timeout of the 105 s request, a dropped connection or a reload): every 1.5 s, exponential backoff and capacity notice on 429/503, stop at a terminal status or after 150 s. No SSE or WebSockets.

## Awakening screen

- Shown until the readiness probe succeeds and the session is ACTIVE. The facility UI mounts only after that, and all actions are disabled before it.
- Title: "Awakening Facility Telemetry Systems..."
- Rotating messages: "Establishing secure facility connection", "Calibrating patient telemetry", "Connecting diagnostic systems".
- States: CHECKING, WAKING (network error, timeout, 502, 503, 504, 429 honoring Retry-After; other statuses count as "unexpected" in diagnostics), FAILED when the total wait passes 120 s, with Retry control and diagnostics (origin, last error category, attempts, elapsed), READY, SESSION_INIT, CAPACITY (Session creation 429, or 503 for the 200-Session cap or 800 MB storage guard: themed notice, retry after `Retry-After` with backoff, never a tight loop), ACTIVE.
- Probe timeout 10 s. Backoff `1 s x 1.6^n`, capped at 8 s, with 20% jitter. Reduced motion shows static text.
- On `SESSION_EXPIRED`: new token, new session, notice "Your previous session expired".
- If no browser storage works, show "Session will not survive a reload".
- An Examination rejected with 503 `CAPACITY` (Examination or job slots full) shows the themed capacity notice and offers a retry after `Retry-After`.

## Required surfaces

Admissions dashboard (three Patient cards with mini EKG), patient workspace, large EKG, Watcher, Examination panel with stages and source badge, execution results table (test, category, source, expected, status, class chip, latency, mode label), findings list, forensic whispers, Autopsy panel (deterministic observation and AI interpretation as separate blocks, copyable before/after code), treatment controls, Verify Cure comparison (before/after, assertion table), reset control with confirm dialog, `/help/` page with the simulation limitation text.

## Exact labels and notices

| Label                                      | When                                                   |
| ------------------------------------------ | ------------------------------------------------------ |
| "AI GENERATED" / "DETERMINISTIC FALLBACK"  | test and Autopsy source                                |
| "AI NOTE (UNTRUSTED)"                      | AI-supplied note field                                 |
| "CONTROLLED IN-PROCESS SIMULATION"         | DIRECT_SERVICE_INVOCATION                              |
| "IN-PROCESS HTTP INJECTION (NO NETWORK)"   | IN_PROCESS_HTTP_INJECTION (post-P0)                    |
| "EXTERNAL HTTP REQUEST"                    | EXTERNAL_HTTP (P1)                                     |
| "EXECUTION MODE UNKNOWN"                   | missing or unknown mode, no simulation claim           |
| "NOT COVERED BY THIS TREATMENT"            | other findings after Verify Cure                       |
| "BEFORE RESET"                             | item epoch below the current reset epoch               |
| "EXAMINATION INTERRUPTED"                  | status INTERRUPTED                                     |
| "EXAMINATION ABORTED: TIME LIMIT EXCEEDED" | status ABORTED_TIMEOUT                                 |
| "APPLY RECOMMENDED TREATMENT"              | shown for the Primary_Vulnerability finding only       |
| "NOT EXECUTED"                             | planned test that did not run (no Failure_Class shown) |

Interrupted and aborted notices show completed and not-executed counts, keep results visible, and offer a new Examination. Fallback reason categories shown: timeout, invalid output, rate limit, not configured, time budget, provider error. Show no credentials or internals.

## Copy rules

- Apply Treatment is a "simulated patch" in the controlled Demo_Lab. It names the single weakness it resolves and never claims to fix every finding.
- A passing Verify Cure covers only the tested payload. Never say "secure".
- Never use the word "real" in any Frontend string, including notices and the `/help/` page. Req 37.8 bans it for Demo_Lab results; this project applies it to all UI strings so the CI check stays simple.
- Say "potential" for security findings and "unhandled server error observed" for crashes.
- Show the Treatment_State that was active for each past Verify Cure attempt. After reset, state that history was preserved.

## Cut line (Req 27.3, 36.9; reduce first, in this order)

1. Watcher: may become a static eye. Never removed.
2. Forensic whispers: may become a simple findings summary line. Never removed.
3. Elaborate animation: may be dropped.

Accessibility, honest labels and the full journey are never cut.
