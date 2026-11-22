---
inclusion: always
---

# UI/UX rules

Source: requirements.md Appendix B item 14 (A-15, approved 2026-11-22) and design 4.3.4 to 4.3.10. Where this file differs, those win.

## Visual direction

A clean hospital that decays, styled as a 1980s hospital terminal: beige plastic casings, inset dark CRT screens for EKG and telemetry, maroon keys for primary actions, off-white chart paper with dark ink. Not a generic cyberpunk dashboard. Animated SVG with Framer Motion (`LazyMotion` with `domAnimation`) or CSS.

- Monospace tabular numerals (`font-variant-numeric: tabular-nums`) for latency, status codes, counts and display rhythms.
- Patient cards are clipboard charts with a wristband ID tag (text: Patient name and short id).
- Ward signs (for example "WARD C, ADMISSIONS") are casing sign plates in `casingText`, as h1 to h3.
- Primary action: one maroon `key` per panel. Every other control is a secondary beige key with a `control` edge.
- New example copy must not use the word "real".

## Stage_Color_Sets (design 4.3.6; theme or `--sc-*` vars only, no ad-hoc hex)

One color set per Decay_Stage, defined in `apps/frontend/src/theme/stage-color-sets.ts`. Key values:

| Token | STERILE | STAINED | DIMMING (high / low) | DARK |
| --- | --- | --- | --- | --- |
| `room` (no text, no control) | `#D7DAD2` | `#D4CDB8` | `#3A3730` / `#2C2A25` | `#070707` |
| `casing` | `#E4DCC8` | `#D8CAA2` | `#CFC5AC` / `#C9BFA6` | `#C8BDA2` |
| `paper` | `#F7F4EA` | `#EFE2BC` | `#DDD4BD` / `#D4CBB4` | `#CFC6AE` |

Shared in all stages: `casingText #2B2620`, `ink #1C1A2B`, `stampInk #8E1520`, `key #7A1F2B` / `keyLabel #F5EBDD`, `tag #E6D3A0` / `tagText #2A2112`, `crtGlass #0C120F`, `crtText #D3E8DA`, `crtTextMuted #8FAA9A`, `focus #2F5FD0`. State roles: `healthy #3DF59A`, `adverse #FFB43A`, `flatline #FF5A66`.

- Text and controls sit only on `casing`, `paper`, `crtGlass`, `key` or `tag`. Never on `room`.
- State role colors (`healthy`, `adverse`, `flatline`) appear only on `crtGlass`: traces, CRT text, class chips (CRT readouts), the Verify Cure PASS/FAIL readout, Status_Area severity labels. Never on casing, paper, keys, frames or decorations.
- Decorative colors (grime, vent shadow, badge, stain, smear, `crtGrid`, sheen, vignette) are never under text or a control and never the only means or the color of a state.
- Contrast: text 4.5:1, non-text, waveform strokes and focus 3:1. Every declared pair in all four stages and both DIMMING levels is checked in CI (`theme.contrast.test.ts`), plus componentwise darkening and 21-step crossfade sampling into DARK. Tightest margin: `focus` on DARK `casing` (3.06). Any change to `casing` or `focus` reruns the test.
- `flatline` and `stampInk` are never body text under 14 px. Stamps are at least 14 px bold uppercase.

## Decay stages (design 4.3.4.1, 4.3.8)

- `deriveDecayStage` and `worstDecayStage` (contracts, pure) use only `deriveEkgState` of the latest terminal Examination: IDLE and STABLE (incl. BASELINE_FAILED) STERILE, RECOVERED STAINED, ADVERSE DIMMING, FLATLINE DARK. While RUNNING, the stage comes from the latest terminal Examination ("EXAMINATION IN PROGRESS", primary key disabled).
- The Admissions ward shows the most decayed Patient stage. The stage is always visible text ("ROOM CONDITION: DARK", "WARD CONDITION: ..."); STAINED adds "RECORDED HISTORY IS PRESERVED".
- STERILE: full light. STAINED: full light, yellowed paper, stains. DIMMING: lowered light, 0.5 Hz flicker only between declared levels, vignette 0.45. DARK: black room, smears, vignette 0.70.
- DARK darkening: a 2 s crossfade once per response that moves the open Room to DARK with at least one Newly_Observed_Flatline. Never on the ward or a Room that is not open. All other stage changes are instant.
- Effective reset: STERILE plus the "history was preserved" text. No-op reset: no change, already-initial notice.

## Gore rules

- Stylized, non-photographic only: smears, stains, morgue-drawer Autopsy frame, toe tag, red-ink stamps.
- Shown only when it matches the recorded state. Toe tag and Patient stamp "FLATLINE RECORDED" only while EKG_State is FLATLINE. Finding-chart stamps name only the recorded Failure_Class ("UNHANDLED SERVER ERROR OBSERVED", "POTENTIAL SECURITY ISSUE", "IMPROPER VALIDATION", "SUSPICIOUS ACCEPTANCE"); VALID_REJECTION gets none.
- Decorations are `aria-hidden="true"`, `pointer-events: none`, placed in reserved bands (room layer, 12 px vent strip, paper margins). They never cover text or controls. Tag and stamp texts stay exposed.

## Clarity layout (design 4.3.9)

- Journey_Step_Bar: `<nav aria-label="Journey">`, seven steps, `aria-current="step"`, visible text such as "Step 3 of 7: Crash found" (Profile/Update reads "Finding recorded"). Step from `deriveJourneyStep` (contracts, pure, rows 7 down to 1). The ward shows "Step 1 of 7: Admit". A NOT_COVERED Verify Cure does not change the step.
- Step action panel: one primary key plus one summary sentence from the design templates.
- Grouped results: always-visible label line (source, Execution_Mode labels, status notices, BASELINE_FAILED with continue key, NOT EXECUTED count, BEFORE RESET); the primary finding as a full chart (or "The tested payloads did not reproduce the primary weakness."); short cards for other findings; folded "{n} tests rejected correctly" (Baseline_Test excluded, omitted at zero); "Show details" reveals every required column.
- Status_Area: CRT strip under the sticky header listing every active mandatory notice in full (severity text, icon, role color). Never scrolls, truncates or collapses. A new notice of the same kind replaces the old one.

## Accessibility

- Never color alone. Class chips and PASS/FAIL use icon plus text plus color.
- Everything is keyboard operable. Focus ring 2 px `#2F5FD0`, 2 px offset, in every stage. Dialogs trap focus.
- EKG and Watcher: `role="img"` with an `aria-label` stating the Patient state (for example "Ledger patient: flatline recorded"; IDLE adds "leads not connected").
- Exactly one `aria-live="polite"` region, inside the Status_Area. It announces EKG_State and Decay_Stage changes, alarms and new notices. No `role="alert"` or `role="status"` elsewhere.
- `prefers-reduced-motion`: pen trace, flicker, darkening, glows and Watcher tracking become static. Text states, stage and sound stay.
- Nothing flashes above 1 Hz. Stricter than the Req 28.6 ceiling of three flashes per second.
- Responsive from 360 px to 1920 px. No horizontal scroll of primary content. `minmax(0,1fr)` grids. Tables become stacked cards under 600 px.

## Bedside EKG (design 4.3.5.1)

- Pen trace on CRT glass: drawn in a loop with an erase gap ahead of the pen. Beats come only from recorded results: 2xx NORMAL complex, 4xx WEAK, others FLAT.
- Fixed display rhythms: IDLE no trace, "LEADS NOT CONNECTED"; STABLE and RECOVERED 60/min; ADVERSE 110/min irregular with a pause after each anomaly; FLATLINE flat, "NO PULSE". RECOVERED adds a history strip "PRIOR FLATLINE (RECORDED)".
- Rate numerals describe the display rhythm, never a measured vital, and carry the "atmosphere" tag.

## Sound (design 4.3.7)

- ON by default. Synthesized with Web Audio only, no audio files.
- Sound_Toggle "MONITOR SOUND" (`aria-pressed`) in the sticky header, visible from the first screen. Persisted as `sanitarium.sound.v1` (localStorage, sessionStorage, memory); missing or unknown value means ON.
- Activation gating: nothing plays before the first qualifying `pointerdown`, `keydown` (not a modifier key) or `touchend` leaves the AudioContext running. Earlier events are discarded, never queued, including on the Awakening screen.
- Beeps follow the display rhythm; flatline tone 4 s once per change or opening; alarm once per response with a Newly_Observed_Flatline. Every sound has a text equivalent; the alarm announcement is made whether sound is on or off.
- Master gain only 0 or 0.2 (max gain 0.2), no volume control, voices never overlap. Mute reaches silence within 100 ms.

## Telemetry fidelity

`deriveEkgState` (in `packages/contracts`) is pure and uses only recorded results, findings, verifications and treatment epochs.

Conditions are evaluated in this order (design 4.3.4):

| Order | State | Text |
| --- | --- | --- |
| 1 | IDLE | "NO TELEMETRY RECORDED" (no ExecutionResults; no trace, "LEADS NOT CONNECTED"). Reset newer than all results: "RESET, NO NEW TELEMETRY" |
| 2 | RECOVERED | "CURE VERIFIED FOR THE TESTED PAYLOAD" (latest verification after the latest flatline is PASS) |
| 3 | FLATLINE | "FLATLINE RECORDED" |
| 4 | ADVERSE | "ANOMALIES RECORDED" |
| 5 | STABLE | "NO ANOMALIES IN LAST EXAMINATION" |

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
3. Elaborate animation: may be reduced to static versions: the pen trace (static trace), DIMMING flicker (high level), DARK darkening (instant), "NO PULSE" glow, and the stain, smear, vignette, morgue-drawer and toe-tag graphics (flat CSS shapes). Toe tag and stamp texts stay.

Never cut: accessibility, honest labels, the full journey, `deriveDecayStage`, `worstDecayStage` and stage texts, the Stage_Color_Sets and their CI contrast test, EKG_State texts, "NO PULSE" and "LEADS NOT CONNECTED", the Journey_Step_Bar, step action panel and summaries, result grouping and "Show details", the Status_Area and its live region, and the sound accessibility rules (text equivalents, Sound_Toggle, mute within 100 ms, max gain 0.2, no sound before activation).
