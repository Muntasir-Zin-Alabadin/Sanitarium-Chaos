# Ideas backlog

Ideas to revisit (not in the spec yet; each needs user approval and a design/steering update before building).

## Theme and hospital details (from 2026-11-20 chat)

- Monitor-style monospace numbers and an EKG grid behind panels.
- Patient cards as clipboard charts with wristband-style ID tags.
- Ward signage for headings (for example "WARD C, ADMISSIONS").
- One cold clinical teal accent (contrast-checked; flatline red never on light surfaces).

## Event-driven scare

Limits: no flashing above 1 Hz, no sound unless the user opts in, static under reduced motion.

- On a Flatline the EKG goes flat, the Watcher's eye snaps open toward the crashed test row, and a whisper appears.
- A hidden easter egg (Watcher or `/help/`).

## FNAF-style ideas (user loved these)

- The Watcher moves only when you are not looking (tab hidden or scrolled away).
- A "ward camera" CCTV view of the three Patients, where a crashed Patient's bed is empty next time you look.
- A night-shift clock from 12 AM to 6 AM, one hour per Examination.
- Atmosphere text is tagged decorative so it is never mistaken for a result.

## Latency display

- Show the measured in-process value precisely, for example "0.04 ms (in-process)", instead of rounding to "0 ms".
- Never add fake delay.

## Proposed order

The user agreed visuals come before Gemini; the exact reorder of `tasks.md` is not yet approved.

- Visual work: Nov 21-23.
- Phase 3 limits: Nov 24-26.
- Phase 4 Gemini: Nov 27-29.
- Accessibility and polish: Nov 30-Dec 2.
- Submission: Dec 3-4.

Gemini is needed before recording the demo video (about Dec 2), so the video shows at least one AI GENERATED test set and AI Autopsy.
