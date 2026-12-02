# Deployment

This document will be completed in later tasks (Render services, environment variables, migrations, Neon gate V-6, walking skeleton deploy). It currently records the results of the static export build gate (V-1) and the Neon pooled transaction gate (V-6).

## Pinned frontend versions (gate V-1, 2026-11-18)

Resolved versions from `pnpm-lock.yaml`:

| Package                | Version | Notes                                                        |
| ---------------------- | ------- | ------------------------------------------------------------ |
| `next`                 | 16.4.6  | Turbopack build                                              |
| `react`                | 19.3.1  |                                                              |
| `react-dom`            | 19.3.1  |                                                              |
| `@mui/material`        | 9.5.0   |                                                              |
| `@mui/material-nextjs` | 9.5.0   | entry `@mui/material-nextjs/v16-appRouter`                   |
| `@emotion/react`       | 11.14.0 |                                                              |
| `@emotion/styled`      | 11.14.1 |                                                              |
| `@emotion/cache`       | 11.14.0 |                                                              |
| `framer-motion`        | 14.14.0 | the `framer-motion` package is used (not `motion/react`)     |
| `@playwright/test`     | 1.65.1  | devDependency, Chromium build v1255 (Chrome for Testing 159) |

Node used for the gate run: 24.4.0. pnpm 10.34.9.

### Gate V-1 result: PASS

Command: `pnpm --filter frontend gate:export` (script `apps/frontend/gate/check-export.mjs`). It runs `next build` with `NEXT_PUBLIC_API_BASE_URL=https://example.invalid` (default when unset), checks the output files, then serves `out/` with a `node:http` static server on an ephemeral `127.0.0.1` port and loads it in headless Chromium with JavaScript enabled. The server and browser are closed at the end. Set `GATE_SKIP_BUILD=1` to check an existing `out/` without rebuilding.

Gate app (`apps/frontend/src`): root layout with `AppRouterCacheProvider` (`options={{ key: 'mui' }}`) wrapping a client `ThemeProvider` + `CssBaseline` built from the design 4.3.6 tokens; one `m.svg` / `m.path` path animation inside `LazyMotion` with `domAnimation` (static and fully drawn under `prefers-reduced-motion` via `useReducedMotion`); a client component that reads and writes `localStorage` only in `useEffect`; `useSearchParams` inside `<Suspense>`; a static `/help/` page with the Req 37.6 limitation text.

Config: `output: 'export'`, `trailingSlash: true`, `images: { unoptimized: true }`, `reactStrictMode: true`. No `rewrites`, `redirects` or `headers`.

Checks performed (31 passed, 0 failed):

- `next build` exits 0 and prints no warning lines. All three routes (`/`, `/_not-found`, `/help`) are reported as static (prerendered).
- `out/index.html`, `out/help/index.html`, `out/404.html` exist.
- `out/index.html` contains `<style data-emotion="mui ...">` (2 tags): Emotion styles are inlined at prerender.
- `/`, `/?patient=00000000-0000-4000-8000-000000000000` and `/help/` respond 200, have no console message matching `/hydrat|did not match|Minified React error|Text content does not match/i`, no console errors and no page errors.
- Computed `body` background is `rgb(7, 8, 10)` on every page.
- The SVG path exists, its stroke is `rgb(0, 245, 160)`, and its `stroke-dasharray` changes over 1.8 s (animation runs). With `reducedMotion: 'reduce'` it stays at `1 1` (static, fully drawn).
- `useSearchParams` component shows the `patient` query value.
- The `localStorage` component renders its effect result ("first visit recorded", then "previous visit found" on the next load).
- `/help/` shows the limitation text and does not contain the word "real".
- An unknown path is answered with `404.html` and status 404 by the local server. Render Static Site behavior for unknown paths is still unverified (walking skeleton task).

Fixes needed: none for the export. Emotion styles were inlined on the first build with `AppRouterCacheProvider` in the root layout around the client theme provider; `enableCssLayer` was not needed.

Notes:

- `eslint-config-next` 16 enables `react-hooks/set-state-in-effect`, which flags the `useEffect` + `setState` pattern used to read `localStorage` after hydration. The single call in `StoredVisitNotice.tsx` carries an `eslint-disable-next-line` with the reason. Later tasks that read browser storage can instead write into the Zustand store from the effect.
- Local environment only: the C: drive had about 0.1 GB free, so the Chromium download failed with `ENOSPC`. It was installed into `node_modules` with `PLAYWRIGHT_BROWSERS_PATH=0` (and `TEMP`/`TMP` pointed at a folder under `apps/frontend/node_modules`). With that install, run the gate with `PLAYWRIGHT_BROWSERS_PATH=0` set. CI uses the default browser location.

Build output summary:

```
▲ Next.js 16.4.6 (Turbopack)
✓ Compiled successfully
✓ Generating static pages using 5 workers (4/4)
Route (app)
┌ ○ /
├ ○ /_not-found
└ ○ /help
○  (Static)  prerendered as static content
```

## Gate V-6: Neon pooled transactions

Date: 2026-11-18. Result: **PASS** (7/7 checks) with `@prisma/adapter-neon` on the pooled URL. The fallback `@prisma/adapter-pg` was not needed and is not installed. Write transactions use the pooled `DATABASE_URL`; the unpooled URL is only for the Prisma CLI.

### Versions and configuration

| Package                    | Version | Notes                                                       |
| -------------------------- | ------- | ----------------------------------------------------------- |
| `prisma` (CLI, dev)        | 7.10.1  | latest 7.x on the registry (8.0.0 is a release candidate)   |
| `@prisma/client`           | 7.10.1  |                                                             |
| `@prisma/adapter-neon`     | 7.10.1  | WebSocket transport (port 443)                              |
| `@neondatabase/serverless` | 1.2.1   | direct dependency so `neonConfig` can be imported           |
| `dotenv`                   | 18.0.10 | loads `apps/backend/.env` for the CLI config and the script |
| `tsx` (dev)                | 4.23.15 | runs `scripts/verify-neon.ts`                               |

Database: Neon, region us-east-2, PostgreSQL 18.7 (major 18). Node 24.4.0 locally.

- **Config file:** `apps/backend/prisma.config.ts` (`defineConfig` and `env` from `prisma/config`, `import 'dotenv/config'` first, `datasource.url = env('DATABASE_URL_UNPOOLED')`). Prisma 7.10.1 looks for `prisma7.config.*` first and falls back to `prisma.config.*`, so there must be no `prisma7.config.ts` next to it. Prisma 7 does not load `.env` by itself; the `dotenv/config` import does, from the working directory `apps/backend`. No root `.env` is needed.
- **Generator:** `provider = "prisma-client"` (the Prisma 7 generator; the CLI lists `prisma-client-js` as "Legacy"), `output = "../src/generated/prisma"`, `moduleFormat = "cjs"` (the backend is CommonJS). Import from `src/generated/prisma/client`. The output is git-ignored and regenerated by `pnpm --filter backend prisma:generate`, which `typecheck` and `build` run first. `prisma generate` loads `prisma.config.ts`, so `DATABASE_URL_UNPOOLED` must be set even for generation (CI sets it to the throwaway CI Postgres URL). The spike schema has no models; task 1.2 adds them.
- **Runtime client:** `apps/backend/src/prisma/create-prisma-client.ts`: `neonConfig.webSocketConstructor = WebSocket` (Node 22+ global, no `ws` package), then `new PrismaClient({ adapter: new PrismaNeon({ connectionString: DATABASE_URL, max: 5, connectionTimeoutMillis: 15000 }) })`. In 7.10.1 the `PrismaNeon` constructor takes a `@neondatabase/serverless` `PoolConfig` plus optional adapter options.
- **URLs:** `DATABASE_URL` is the pooled URL (host has the `-pooler` suffix) with `sslmode=require`, `channel_binding=require` and `connect_timeout=15`. `DATABASE_URL_UNPOOLED` is the direct URL with `sslmode=require` and `channel_binding=require`. Values live only in the git-ignored `apps/backend/.env`.

### Checks

Command: `pnpm --filter backend verify:neon`. The script uses a normal (not temporary) scratch table `verify_neon_<8 hex>` created through the pooled client and dropped in `finally`. All transactions use `maxWait: 10000`, `timeout: 15000`. Locks are only transaction-scoped. Timings include about 0.5 s per round trip from the local machine (VPN), so they are not representative of Render.

| #   | Check                                  | Result | Time   | Evidence                                                                                                                                                                       |
| --- | -------------------------------------- | ------ | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Connectivity, `SELECT version()`       | PASS   | 3.7 s  | PostgreSQL 18.7, `server_version_num` major 18 (includes cold connect)                                                                                                         |
| 2   | Interactive `$transaction`             | PASS   | 4.7 s  | same `pg_backend_pid()` and `txid_current()` across statements with a 200 ms gap; a thrown error rolled back an insert                                                         |
| 3   | `SELECT ... FOR UPDATE`                | PASS   | 5.8 s  | A locked the row and held it 2 s; B started at 1.1 s, blocked 4.2 s, acquired at 5.3 s, after A finished at 3.7 s; B read A's committed value                                  |
| 4   | `pg_advisory_xact_lock(hashtext(...))` | PASS   | 6.1 s  | key `sanitarium:verify`; `pg_try_advisory_xact_lock` from another transaction returned false while A held it; B acquired at 3.8 s after A finished at 3.1 s; free after commit |
| 5   | `gen_random_uuid()`                    | PASS   | 0.5 s  | returns a v4 UUID                                                                                                                                                              |
| 6   | Parameterized (prepared) statements    | PASS   | 23.0 s | same parameterized query 20 times sequentially plus 2 concurrent transactions x 10: 40/40 correct, no `prepared statement ... already exists` errors                           |
| 7   | `now()`                                | PASS   | 0.5 s  | `pg_typeof(now())` is `timestamp with time zone`, returned as a JS `Date`                                                                                                      |

Total run time 45.9 s. The scratch table was dropped.

### Notes

- Session-level `pg_advisory_lock` was not used or tested; it stays forbidden (Req 4.4).
- The Prisma CLI was not used against the database in this spike (no migrations yet). `prisma migrate deploy` on the direct URL is checked in task 0.4 (gate V-7).
- design.md 5 now shows `provider = "prisma-client"` with `moduleFormat = "cjs"` in the schema sketch, matching the installed version described above.

## Render setup (task 0.4)

Prepared 2026-11-19 (code side only). The Blueprint is `render.yaml` at the repo root. The services have not been created on Render yet, so gate V-7 (build log, migrations applied, `DATABASE_URL_UNPOOLED` visible at build time, failure drill, build time and memory on 512 MB / 0.1 CPU) is still open.

Both services build from the repository root (no `rootDir`): the pnpm workspace needs the root `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml` and `packages/contracts`, and Render makes files outside `rootDir` unavailable to the build. Build filters limit which pushes trigger a deploy. Public HTTPS only.

### Services

| Service          | Type                  | Plan / region | Health check   |
| ---------------- | --------------------- | ------------- | -------------- |
| `sanitarium-api` | Web Service, `node`   | free / ohio   | `/health/live` |
| `sanitarium-web` | Static Site, `static` | (CDN)         | none           |

### Commands

`sanitarium-api`:

- Build: `corepack enable && pnpm install --frozen-lockfile --prod=false --filter "backend..." && pnpm --filter "backend..." run build && pnpm --filter backend db:migrate:retry`
- Start: `node apps/backend/dist/main.js`

`sanitarium-web`:

- Build: `corepack enable && pnpm install --frozen-lockfile --prod=false --filter "frontend..." && pnpm --filter "frontend..." run build`
- Publish directory: `./apps/frontend/out`
- Header: `X-Content-Type-Options: nosniff` on `/*` (CSP follows in task 1.20). No rewrite routes.

Notes:

- `--prod=false` installs devDependencies (TypeScript, Prisma CLI, Next.js build tooling), which the build needs.
- `backend...` and `frontend...` select the app plus its workspace dependencies. `pnpm run` builds them in topological order, so `@sanitarium/contracts` is built before the app (checked locally).
- The backend `build` script runs `prisma generate` first. `prisma.config.ts` reads `DATABASE_URL_UNPOOLED`, so that variable must be set for the build.
- `db:migrate:retry` (`apps/backend/scripts/migrate-retry.mjs`) runs `prisma migrate deploy` up to 5 times with 3 s between attempts, retries only on connection errors (P1001, P1002, ETIMEDOUT, ECONNRESET, "Can't reach database server"), exits with the last exit code and redacts database URLs. Pre-deploy commands are not used (D-7).
- The start command uses `node` directly instead of `pnpm --filter backend start:prod` (same `node dist/main.js`). It does not depend on pnpm being on the PATH at runtime, and Render's SIGTERM reaches the Nest process directly (`enableShutdownHooks()`).
- `@playwright/test` has no install script, so installing the frontend downloads no browsers (checked locally: no `.local-browsers` folder after a clean install). `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD` is therefore not set.
- Local check on 2026-11-19: `pnpm --filter backend db:migrate:retry` could not reach the Neon direct endpoint on port 5432 from the development machine (P1001 on all 5 attempts, exit 1), although a plain TCP connect to port 443 and 5432 succeeded. The retry and give-up path worked as designed. `migrate deploy` against Neon is still unverified, see gate V-7.
- If `corepack enable` fails on Render, replace it in both build commands with `npm install -g pnpm@10.34.9`.

### Environment variables

| Service          | Name                       | Value                                 |
| ---------------- | -------------------------- | ------------------------------------- |
| `sanitarium-api` | `NODE_VERSION`             | `22`                                  |
| `sanitarium-api` | `DATABASE_URL`             | secret, set in dashboard              |
| `sanitarium-api` | `DATABASE_URL_UNPOOLED`    | secret, set in dashboard              |
| `sanitarium-api` | `FRONTEND_ORIGIN`          | `https://sanitarium-web.onrender.com` |
| `sanitarium-api` | `EXTERNAL_TESTING_ENABLED` | `false`                               |
| `sanitarium-web` | `NODE_VERSION`             | `22`                                  |
| `sanitarium-web` | `NEXT_PUBLIC_API_BASE_URL` | `https://sanitarium-api.onrender.com` |

`GEMINI_API_KEY` is not set yet (task 4.13; secret, set in dashboard). `PORT` is set by Render. The two origins are predictions; follow design 3.2.5 if Render assigns a different URL.

### Build filters

- `sanitarium-api`: `apps/backend/**`, `packages/contracts/**`, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `render.yaml`
- `sanitarium-web`: `apps/frontend/**`, `packages/contracts/**`, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `render.yaml`

## Render first deploy (task 0.4, 2026-11-19)

This section supersedes the "not created yet" note in "Render setup (task 0.4)" above.

### Result

- `sanitarium-api` (Web Service, free, Ohio) and `sanitarium-web` (Static Site) were created from `render.yaml` through a Render Blueprint.
- `https://sanitarium-api.onrender.com/health/live` returned `{"status":"ok"}` (checked 2026-11-19).
- `https://sanitarium-web.onrender.com/help/` served the help page (checked 2026-11-19).
- The build log showed `No pending migrations to apply.` and `[migrate-retry] succeeded on attempt 1`. Running `prisma migrate deploy` at the end of the build command works on Render Free (D-7).
- Gate V-7 is verified (build memory not measured). The failure drill passed, see "Failure drill (task 0.4, 2026-11-19)" below.
- Render runtime facts from the build and runtime logs: Node 22.23.5 (from `NODE_VERSION`), corepack downloaded pnpm 10.34.9, `WEB_CONCURRENCY=1`, port 10000.

### Lessons

- The first two deploys failed with `P1001`. Cause: `DATABASE_URL_UNPOOLED` on Render still held the password from before a Neon password reset. The symptom was `P1001` (cannot reach the database server), not an authentication error. After any Neon password reset, update both `DATABASE_URL` and `DATABASE_URL_UNPOOLED` on Render and locally.
- Both URLs now carry `connect_timeout=15` (`.env.example` and design 3.2.3, 3.3).
- From the development machine, Postgres port 5432 accepts the TCP connection but gets no reply (VPN or firewall). Migrations therefore cannot run locally against Neon; they run in the Render build. The runtime adapter (`@prisma/adapter-neon`) uses WebSocket on port 443 and works locally.

### Failure drill (task 0.4, 2026-11-19)

Gate V-7 failure drill. Result: **PASS**. Gate V-7 is now verified, with build memory not measured.

Setup: branch `drill/0.4-failing-migration` (commit `9405395`) added migration `0002_drill_failure` containing `SELECT 1/0;`. The `sanitarium-api` service was pointed at that branch and deployed.

Observed:

- The build failed at `prisma migrate deploy` with a division-by-zero error. `migrate-retry` exited at once because it was not a connection error. Render reported "Build failed".
- During the failed deploy, `/health/live` kept returning `{"status":"ok"}` from the previous version.
- Prisma left an unfinished row for `0002_drill_failure` in `_prisma_migrations`. It was removed in the Neon SQL editor with `DELETE FROM _prisma_migrations WHERE migration_name = '0002_drill_failure' AND finished_at IS NULL;`. A check query then showed only `0001_init` (finished 2026-11-19 20:01:40 UTC).
- The service was pointed back to `main` and deployed manually: "No pending migrations to apply", then live.
- The drill branch was deleted locally and on `origin` afterwards.

Measurements:

| Item                                                  | Value                                                    |
| ----------------------------------------------------- | -------------------------------------------------------- |
| Good build, build command start to "Build successful" | about 18 s (11:20:53 to 11:21:10)                        |
| Good deploy, build start to live                      | about 45 s                                               |
| Earliest failed first deploy                          | 34.6 s                                                   |
| Build memory                                          | not measured (Render Free shows no build memory metrics) |

### Runbook: failed migration in production

- A failed migration leaves an unfinished row in `_prisma_migrations`. Later `prisma migrate deploy` runs then fail with P3009 until it is resolved.
- Recovery: fix forward with a new migration, or remove the failed record. Either delete the unfinished row (as in the drill) or run `prisma migrate resolve --rolled-back <name>`. Both need the direct connection, so run them from the Neon SQL editor; the development machine cannot reach port 5432.
- If the failed migration partly applied changes, undo or complete them by hand before marking it rolled back.
- Migrations must stay additive (expand, then contract): during a deploy the old and new versions share one database.

## Global limits and restarts (task 3.7, Req 38.19, 38.22, 38.23)

Where each global limit keeps its state, and what a Render restart does to it. Every rejection reports the store in `error.limit.store`.

| Global limit                 | Store                                                                                                   | Survives Render restart | Protection after restart                                          |
| ---------------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------- | ----------------------------------------------------------------- |
| Concurrent Examination slots | Database lease rows                                                                                     | Yes                     | Slots held by live work stay held. Orphaned slots free after TTL. |
| Active execution job slots   | Database lease rows                                                                                     | Yes                     | Same as above.                                                    |
| Gemini requests per day      | Database counter (conditional upsert, task 3.8)                                                         | Yes                     | Daily cap unchanged.                                              |
| Gemini requests per minute   | Database fixed-window counter (task 3.8)                                                                | Yes                     | Per-minute cap unchanged.                                         |
| Session creation rate        | Database count of Sessions created in the last 60 s of database time, plus the active Session cap (200) | Yes                     | Creation budget unchanged.                                        |
| Overall request rate         | Process memory (sliding 60 s window, one window per process)                                            | No (resets)             | Best-effort burst control only.                                   |

Rejections:

- `POST /sessions` for a token with no active Session: 429 `RATE_LIMITED` (`session_creation_rate`, `SESSION_CREATE_PER_MINUTE`, default 10), 503 `CAPACITY` (`active_sessions`, `MAX_ACTIVE_SESSIONS`, default 200) or 503 `CAPACITY` (`storage`, `pg_database_size` above `DB_SIZE_GUARD_MB`, default 800; `limit` is in MB). Checked inside the create transaction under the global advisory lock, after the resume lookup, so resuming an active Session is never rejected.
- Any route except `/health/*`: 429 `RATE_LIMITED` (`overall_request_rate`, `store: memory`, `REQUEST_WINDOW_PER_MINUTE`, default 120). CORS preflights end before the window and are not counted.
- Retry-After: the 503s send `RETRY_AFTER_SECONDS` (30). The creation-rate 429 sends the seconds until enough counted creations leave the 60 s window; the request-window 429 sends the seconds until its oldest admitted request leaves the window (both at least 1).

The overall request window is **not a security boundary**. It resets on every restart and is shared by all clients, because trust proxy is off in P0 and the client IP cannot be read safely (D-19). Worst case after a restart: one additional window of overall requests (120) is admitted. No database-backed limit (Gemini per minute and per day, Session creation budget, active Session cap, storage guard, slot leases, per-Session execution quota) is reset.

## Checking Gemini

If every result still shows DETERMINISTIC FALLBACK although `GEMINI_API_KEY` is set on Render, run the diagnostic locally. It makes one call per response schema (tests, Autopsy), prints ok or failed, the HTTP status, the redacted SDK error message and the reason category, and whether the output is accepted. The key is read from the shell only and is never stored or printed.

```powershell
$env:GEMINI_API_KEY="..."; pnpm --filter backend verify:gemini
```

`GEMINI_MODEL` is optional (default `gemini-2.5-flash`).

On Render, open the service logs and search for `gemini.call`. Each line has `gemini.ok`, `gemini.reason` (`TIMEOUT`, `RATE_LIMIT`, `PROVIDER_ERROR`, `INVALID_OUTPUT`, `TIME_BUDGET`) and, for SDK errors, `gemini.providerStatus` (for example 400, 403 or 404 for a bad key or model name, 429 for quota). No `gemini.call` line means the call was skipped before it started: `NOT_CONFIGURED` (key missing in the service environment), `RATE_LIMIT` from the database counters, or `TIME_BUDGET`.
