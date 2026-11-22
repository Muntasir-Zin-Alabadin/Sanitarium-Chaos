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
