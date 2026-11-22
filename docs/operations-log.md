# Operations log

Weekly checks of the deployed app from submission until the end of judging on 2027-01-29 (Req 34.4, 34.5; design 12). Free-tier limits of Render, Neon and Gemini can change and are not guaranteed; re-check the numbers below after any provider notice.

Deployment: `https://sanitarium-web.onrender.com` (Static Site), `https://sanitarium-api.onrender.com` (Render Free Web Service), Neon Free. Details in [deployment.md](deployment.md).

## Weekly check procedure

Set a recurring weekly calendar entry. Add one row per check to the log below.

1. **Cold start.** Open the site after the Backend has been idle at least 15 minutes. The Awakening screen must reach the facility in under 2 minutes. Record the time to READY.
2. **Journey.** Run the full Demo_Lab journey on one Patient (Admission, Examination, Flatline, Autopsy, Apply Treatment, Verify Cure PASS, Recovery), then Reset it.
3. **Neon.** In the Neon console: CU-hours used this month (limit 100 per month, unverified, see gate V-5), storage (limit 1 GB, unverified, see gate V-5), project state.
4. **Render.** Service healthy, instance hours (750 per workspace per month), build minutes, no suspension or limit notices.
5. **Gemini.** Only once `GEMINI_API_KEY` is set: in Google AI Studio, key valid, daily and per-minute usage. The free-tier limits are unverified, see gate V-4.
6. **Migrations.** `GET https://sanitarium-api.onrender.com/health/ready` returns 200 and `migrationHead` equals the newest folder in `apps/backend/prisma/migrations` (now `0002_retention_count`).
7. **After a restart.** If Render restarted the service, check the notes in [deployment.md](deployment.md), "Global limits and restarts": only the in-memory request window resets.

## Thresholds and actions (design 12)

| Signal                                       | Threshold                | Action                                                                                                |
| -------------------------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------- |
| Neon CU-hours                                | above 70% of the month   | Lower `MAX_ACTIVE_SESSIONS` on Render and run a manual cleanup of expired Sessions (Neon SQL Editor)  |
| Neon storage                                 | above 600 MB             | Same as above. The Backend refuses new Sessions at 800 MB (`DB_SIZE_GUARD_MB`).                       |
| Awakening time                               | 2 minutes or more        | Check Render logs and `/health/ready`; record the cause                                               |
| Journey step fails                           | any                      | Reproduce locally with `pnpm e2e:local`; fix forward                                                  |
| Provider email about limits or plan changes  | any                      | Re-check the affected numbers at once and update this file and [deployment.md](deployment.md)         |
| Gemini usage near `GEMINI_MAX_PER_DAY` (100) | regular daily exhaustion | Leave it: the fallback covers the journey. Never raise the caps above the verified free-tier numbers. |

Manual cleanup: expired Sessions are deleted with their dependent rows by cascade, for example `DELETE FROM session WHERE expires_at < now();` in the Neon SQL Editor. The Backend also cleans up opportunistically when a new Session is created (at most `CLEANUP_BATCH` per hourly run).

## Measured values

| Item                             | Value                          |
| -------------------------------- | ------------------------------ |
| Cold start (idle to READY)       | TBD (needs user)               |
| V-2 Render long request (85 s)   | TBD (needs user), see gate V-2 |
| V-3 load check (2 Examinations)  | TBD (needs user), see gate V-3 |
| Gemini free-tier RPM / RPD       | TBD (needs user), see gate V-4 |
| Neon CU-hours / storage baseline | TBD (needs user), see gate V-5 |
| Render healthCheckPath spin-down | unverified, see gate V-7       |

## Log

| Date       | Check                         | Result                                                                                                                                                             |
| ---------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-11-19 | First deploy (task 0.4)       | `/health/live` returned `{"status":"ok"}`; `/help/` served. Migrations applied in the Render build. Failure drill passed (see deployment.md).                      |
| 2026-11-21 | Cross-origin and site headers | CORS preflight from the allowed origin passed; a wrong origin got no `allow-origin`. `nosniff` and HSTS present; CSP header check open (task 1.20, gate V-8).      |
| 2026-11-21 | Deployed journey              | Ledger/Transfer and Authentication/Login passed end to end. Profile/Update incomplete (Autopsy opened on a non-primary finding); to redo. Cold start not measured. |
