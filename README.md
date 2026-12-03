# Sanitarium Chaos

Sanitarium Chaos is AI-assisted API resilience testing and forensic remediation, presented as a fictional haunted medical research facility. You admit a demo Patient (an API endpoint), run an Examination of generated test cases, read the Autopsy of a failure, apply a Treatment, and verify the cure. Demo_Lab results are a controlled in-process simulation inside the Backend, not tests against live third-party systems.

## Monorepo layout

```
packages/contracts   Shared Zod schemas, constants and pure functions (browser-safe)
apps/backend         NestJS API on Express, Prisma 7 (PostgreSQL)
apps/frontend        Next.js App Router, static export to apps/frontend/out
docs/                Deployment, operations log, handoff notes
.env.example         Every environment variable, placeholder values only
```

## Prerequisites

- Node.js 22.12 or newer
- pnpm 10 (`corepack enable` picks up the version pinned in `package.json`)
- Docker (local PostgreSQL 16 for integration tests and the local journey)

## Install

```sh
corepack enable
pnpm install            # also builds packages/contracts
pnpm hooks:install      # optional: pre-commit hook with gitleaks
```

## Environment variables

`.env.example` lists every variable the Backend and Frontend read, with placeholders. `pnpm check:env-example` (part of `pnpm check:static` and CI) fails if one is missing or a value is not a placeholder.

- Backend: copy the Backend section to `apps/backend/.env` (git-ignored). Required: `DATABASE_URL` (pooled), `DATABASE_URL_UNPOOLED` (direct, used by the Prisma CLI), `FRONTEND_ORIGIN` (exact origin, no trailing slash). Everything else has a default. `GEMINI_API_KEY` is optional; without it every test set and Autopsy uses the deterministic fallback. The Backend validates the environment at startup and refuses to start on an invalid value; error messages name the variable, never its value.
- Frontend: `NEXT_PUBLIC_API_BASE_URL` is the only public variable, read at build time (https origin; http only for localhost). Put it in `apps/frontend/.env.local` (git-ignored) or the shell environment.
- Never commit `.env` files. The full variable tables for Render are in [docs/deployment.md](docs/deployment.md).

## Database and Prisma migrations

The schema is `apps/backend/prisma/schema.prisma`; migrations live in `apps/backend/prisma/migrations`. The Prisma CLI reads `DATABASE_URL_UNPOOLED` through `apps/backend/prisma.config.ts`.

```sh
pnpm --filter backend prisma:generate              # generate the client (build and typecheck run it too)
pnpm --filter backend exec prisma migrate deploy   # apply migrations to DATABASE_URL_UNPOOLED
pnpm --filter backend db:migrate:retry             # same, with 5 attempts on connection errors (used by the Render build)
```

Migrations must stay additive (expand, then contract). Recovery from a failed migration is in [docs/deployment.md](docs/deployment.md), "Runbook: failed migration in production".

## Local run

1. Start PostgreSQL: `pnpm db:local:up` (Docker, host port 15432) or `pnpm db:test:up` (port 5432).
2. In `apps/backend/.env` point both database URLs at it, and set `DATABASE_DRIVER=pg`, `NODE_ENV=development` and `FRONTEND_ORIGIN=http://localhost:3000`. The default driver `neon` is for Neon.
3. Apply migrations: `pnpm --filter backend exec prisma migrate deploy`.
4. Build and start the Backend: `pnpm --filter "backend..." run build`, then `node --env-file=apps/backend/.env apps/backend/dist/main.js` (port 3001 by default).
5. Start the Frontend with `NEXT_PUBLIC_API_BASE_URL=http://localhost:3001` set: `pnpm --filter frontend dev`.

`pnpm e2e:local` does all of this on a throwaway database and runs the Playwright journey for the three Patients.

## Build and start

```sh
pnpm build                          # contracts, backend, frontend (static export + CSP meta)
pnpm --filter backend start:prod    # node dist/main.js
```

The static site is `apps/frontend/out`; serve it from any static host. Render build and start commands are in [docs/deployment.md](docs/deployment.md).

## Tests and checks

```sh
pnpm lint
pnpm typecheck
pnpm test:unit                  # unit and property tests (Jest, fast-check)
pnpm db:local:up                # then:
pnpm test:integration:local     # integration tests against Docker PostgreSQL 16
pnpm e2e:local                  # Playwright journey on the local stack, no Gemini key
pnpm check:static               # advisory locks, no axios, NEXT_PUBLIC_ names, UI strings, .env.example
pnpm check:selftest             # proves each static check fails on bad samples
pnpm format:check
pnpm --filter frontend gate:export:local   # static export gate in headless Chromium
```

CI (`.github/workflows/ci.yml`) runs these plus a full-history gitleaks scan.

## Local CLI Runner (Field Kit)

`packages/cli` is a standalone, dependency-free Node runner (native `fetch`) that probes one HTTP endpoint from your own machine. It sends a baseline request, then nine adversarial payloads (one per category), and classifies each response by status code into `UNEXPECTED_CRASH` (status >= 500), `VALID_REJECTION` (4xx), `SUSPICIOUS_ACCEPTANCE` (a 2xx on a mass-assignment or SQL-canary payload) or `IMPROPER_VALIDATION`. Results print as a retro-clinical summary table with a crash and anomaly count.

```sh
npx sanitarium-cli examine http://localhost:3000/your-endpoint --body '{"example":"payload"}'
```

The package is `sanitarium-cli` on npm (the installed command is `sanitarium`). npx downloads it the first time you use it.

### Before you run it

- The endpoint must be running and reachable from your machine.
- The body you pass must be a valid request, because it is the baseline. If it fails, the report says `BASELINE FAILED`, prints a warning, exits 3 (when no crash was seen) and the other results are unreliable.
- Endpoints that create data (signup, create order) need unique values each run (for example a new email), otherwise the baseline fails with a duplicate error.
- Pass auth with `--header "Authorization: Bearer <test token>"`. Use a test token, never a production one. Headers are never saved to the morgue.
- It only fits JSON endpoints and tests one endpoint per run. It judges status codes only, so it cannot find authorization or business-logic bugs.
- PowerShell: escape the inner quotes of `--body`: `'{\"email\":\"a@b.com\"}'`.
- The morgue file is written to the folder you run it from. Commit it in the repo you want protected, not in this one.

Exit codes for `examine`: `0` no crash and baseline OK, `1` a crash was observed, `2` usage error, `3` the baseline failed and no crash was seen.

Any payload that crashes the endpoint (status >= 500) is appended to `.sanitarium-morgue.json` in the current working directory (deduplicated by category and URL). Replay the morgue to check whether a fix holds:

```sh
npx sanitarium-cli replay
```

Each saved payload is re-sent to its URL and reported as `FIXED` (no longer >= 500), `STILL CRASHING` or `UNREACHABLE` (no response). Headers are never saved to the morgue, so replays send none.

### Keep bugs fixed: CI regression gate

`sanitarium replay` replays the morgue without needing the original target URL:

```sh
npx sanitarium-cli replay                                        # ./.sanitarium-morgue.json, saved URLs
npx sanitarium-cli replay --morgue ci/morgue.json --base-url http://localhost:8080
```

`--base-url` sends each saved path to that origin instead of the saved URL, so a morgue recorded against `localhost:3000` can be replayed against a CI server on another port. The exit code is 1 when any saved payload is `STILL CRASHING` or `UNREACHABLE`, and 0 otherwise, including an empty or missing morgue ("Morgue empty; nothing to replay.").

To use it as a gate, commit `.sanitarium-morgue.json` after `examine` finds a crash and keep it after the fix. [`.github/workflows/sanitarium-morgue.yml`](.github/workflows/sanitarium-morgue.yml) is a minimal workflow: it builds the CLI, starts the app from `SANITARIUM_START_CMD` (after `SANITARIUM_BUILD_CMD`), waits for `SANITARIUM_BASE_URL` to answer, then runs `node packages/cli/dist/bin/sanitarium.js replay --base-url "$SANITARIUM_BASE_URL"`. A returning crash fails the build. With no committed morgue the job skips the app and passes. Set those env values, plus any env your app needs to start, for your own repo.

### Safety

- URLs with a username or password in them are rejected. Use `--header` instead.
- Only the origin and path are shown and saved. The query string and fragment are dropped.
- The morgue file is untrusted input (size, entry count, URL scheme and method are checked). In CI prefer `--base-url`, so replays go only to the host you name.
- Redirects are not followed. A 3xx is recorded as a status.
- Errors print only a category, never the message or URL.

The runner executes entirely on your machine, so the hosted backend never sends the request. That keeps server-side request forgery out of scope: the deployed service never accepts a user-supplied target URL.

## Simulation limitation

Demo_Lab Patients run as direct service invocation inside the Backend process (label "CONTROLLED IN-PROCESS SIMULATION"). In this mode the HTTP server, routing, DTO validation pipes, guards, interceptors, exception filters, TLS and the Render platform are not exercised. No network request is sent to a Patient. Apply Treatment is a simulated patch; no developer source file is edited. A passing Verify Cure covers only the tested payload.

## Data handling

- All Demo_Lab Patients, payloads, credentials, responses and stack traces are synthetic.
- The session token stays in the browser and travels only in the `X-Session-Token` header. The Backend stores only its SHA-256 hash. Session data is ephemeral (24 h after the last activity).
- Data is sent to the Gemini API only when `GEMINI_API_KEY` is set on the Backend. The Backend then sends a sanitized copy (passwords, credentials, keys, tokens, cookies, email addresses and phone numbers removed). That copy leaves the Backend and is subject to the provider's data terms for the Gemini API tier in use. Stored payloads that Verify Cure replays are never sent.

## Docs

- [docs/deployment.md](docs/deployment.md): topology, Render and Neon setup, gates, limits and restarts
- [docs/operations-log.md](docs/operations-log.md): weekly checks and monitoring thresholds
- [docs/security-scanning.md](docs/security-scanning.md): gitleaks setup
- [docs/handoff.md](docs/handoff.md): project memory and implementation notes

## License

[MIT](LICENSE)
