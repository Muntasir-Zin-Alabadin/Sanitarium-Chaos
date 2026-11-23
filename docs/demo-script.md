# Demo video script (draft)

Status: draft for task 6.8. Target length 2:30, hard cap 2:40 (the Devpost limit is under 3:00). Patient: Ledger/Transfer (primary weakness "Negative amount reaches the debit step", a simulated unhandled server error).

| Item                                    | Value            |
| --------------------------------------- | ---------------- |
| App URL (checked working before take)   | TBD (needs user) |
| Gemini enabled on the deployment        | TBD (needs user) |
| YouTube link (public, duration checked) | TBD (needs user) |

## Before recording

- Warm the backend: open the app URL 2 to 3 minutes before the take and wait for the facility UI to replace "Awakening Facility Telemetry Systems...". Render Free sleeps after 15 minutes idle.
- Reset Ledger/Transfer so it starts at "Step 1 of 7: Admit" in STERILE light.
- Leave "MONITOR SOUND" on and click once on the page before recording, so audio is active (no sound plays before the first interaction).
- Browser at 1920 x 1080, zoom 100%, no other tabs or notifications.
- Plan at least two takes. Keep the second take for D16 if the first one runs long.

## Timed outline

| Time        | Screen                                                                                                                                                       | Narration (short)                                                                                                                                                                       |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0:00 - 0:12 | Admissions ward: beige terminal casings, three clipboard charts with mini EKGs, step bar "Step 1 of 7: Admit".                                               | "Sanitarium Chaos tests APIs as if they were patients in a 1980s hospital. Each endpoint is a Patient."                                                                                 |
| 0:12 - 0:22 | Admission: open Ledger/Transfer. Room view, bedside EKG reads "LEADS NOT CONNECTED".                                                                         | "I admit the ledger transfer endpoint. No telemetry is recorded yet."                                                                                                                   |
| 0:22 - 0:42 | Press "START EXAMINATION". "EXAMINATION IN PROGRESS", then baseline result and test list with the source label.                                              | "One examination runs a valid baseline, generates tests in nine categories and executes them. The label shows whether tests were AI generated or came from the deterministic fallback." |
| 0:42 - 0:55 | Results table: point at "CONTROLLED IN-PROCESS SIMULATION" and the class chips.                                                                              | "Every result is labeled by how it ran. Here that is a controlled in-process simulation inside the Demo_Lab."                                                                           |
| 0:55 - 1:15 | Flatline: EKG goes flat with "NO PULSE", flatline tone and alarm, room crossfades to DARK, toe tag "FLATLINE RECORDED", step bar "Step 3 of 7: Crash found". | "A negative amount reached the debit step. An unhandled server error is observed: flatline. The room goes dark because the recorded result says so."                                    |
| 1:15 - 1:38 | Press "PERFORM AUTOPSY". Morgue-drawer frame, deterministic observation and AI interpretation blocks, before and after code.                                 | "The autopsy keeps the deterministic observation apart from the interpretation, and recommends one treatment with before and after code."                                               |
| 1:38 - 1:52 | Press "APPLY RECOMMENDED TREATMENT". Step summary names the simulated patch "Negative amount guard".                                                         | "The treatment is a simulated patch. It edits no source file and resolves only this one weakness."                                                                                      |
| 1:52 - 2:12 | Press "VERIFY CURE". Before and after comparison, assertion table, PASS readout.                                                                             | "Verify Cure replays the exact payload that failed, plus a valid baseline. PASS covers only this tested payload. Other findings are marked not covered by this treatment."              |
| 2:12 - 2:24 | Recovery: steady 60/min rhythm, "PRIOR FLATLINE (RECORDED)" strip, light returns with stains, "Step 7 of 7: Recovered".                                      | "The patient recovers. The stains stay, because the history is preserved."                                                                                                              |
| 2:24 - 2:34 | Repository view: `.kiro/specs`, `.kiro/steering`, `.kiro/hooks`.                                                                                             | "Built with Kiro: a spec with numbered correctness properties, five steering files and three hooks. Testing your own API is roadmap work behind a flag that is off by default."         |

Total: 2:34. If a take runs over 2:40, shorten the Autopsy and Verify Cure narration first, never the Flatline or Recovery shots.

## Wording rules for the take

- Say "controlled in-process simulation", "simulated patch", "unhandled server error observed" and "potential" for security findings.
- Never say the endpoint is "secure" or "fixed". Say "cure verified for the tested payload".
- Present testing of a user-provided API only as roadmap work, never as available now.
- Claim only Kiro features with committed configuration (spec, steering, the three hooks). Custom agents and MCP are not mentioned unless task 6.6 confirms them.
- Show the source label that the take actually records ("AI GENERATED" or "DETERMINISTIC FALLBACK"), and say only what it shows.
