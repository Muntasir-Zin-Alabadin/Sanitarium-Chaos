# Handoff (project memory)

Dated 2026-11-19. Read this first in a new session. Never print or copy values from `apps/backend/.env`.

## Spec

- Location: `.kiro/specs/sanitarium-chaos/` (`requirements.md`, `design.md`, `tasks.md`). Requirements win over design where they differ.
- Requirements: amendments A-1 to A-14 and clean-ups C-1 to C-5 applied. All decisions D-1 to D-19 resolved; D-8 and D-18 deferred to P1.
- C-4 (approved 2026-11-19): HTTP 500 only for an unexpected internal error, envelope code `INTERNAL_ERROR`, generic message, `requestId`, no internals (Req 20.5).
- C-5 (approved 2026-11-19): D-7 recovery is the Neon SQL Editor (delete the unfinished `_prisma_migrations` row or mark it rolled back) or a fix-forward migration pushed to `main`; no local runs (port 5432 blocked).
- Design: approved. Tasks: `tasks.md`.

## Hackathon

- Deadline 2026-12-04 2:00 PM PT (Devpost shows Dec 5 01:00 GMT+3).
- The project must be newly created in the Oct 30 to Dec 4 period. Judging runs through 2027-01-29.
- License MIT.
- Repo: github.com/Muntasir-Zin-Alabadin/Sanitarium-Chaos, branch `main`. Private until about 2026-12-03, then public. Before making it public: run a full-history gitleaks scan and check that the license shows in the GitHub About section.

## Phase 0 status

- Phase 0 closed 2026-11-19. Checkpoint 0.11 gate passed: frontend static export build and `gate:export` (31/31), unit tests, lint, typecheck, `check:static` and integration tests (local Docker DB) all green.
- Done: 0.1, 0.2 (gate V-1 PASS), 0.3 (gate V-6 PASS), 0.4 (gate V-7 PASS, failure drill passed; build memory not measured), 0.5, 0.6, 0.7, 0.8, 0.9, 0.10, 0.11.
- 0.3 details: Prisma 7.10.1, `@prisma/adapter-neon`, generator `prisma-client` with `moduleFormat = "cjs"`.
- 0.7: the hooks exist as command actions but have not yet been observed firing live.
- 0.4: first Render deploy live; failure drill passed (see `docs/deployment.md`, "Failure drill (task 0.4, 2026-11-19)" and the runbook below it). The drill branch `drill/0.4-failing-migration` was deleted locally and on `origin`. Runbook: a failed migration leaves an unfinished `_prisma_migrations` row that blocks later deploys (P3009); clear it from the Neon SQL editor.

## Phase 1 status

- Done: 1.1, 1.2, 1.3, 1.4.
- 1.2: migration `0001_init` exists (the first real migration; the next Render deploy applies it to Neon). Verify Cure code must insert the VerificationAttempt row before its ExecutionResults in one transaction (FK `execution_result.verification_id`). Deviations are recorded in design 5.2.
- 1.4: env is validated by `validateEnv` in `apps/backend/src/config/env.schema.ts` (pure, used for Property 36 in task 1.6). Startup refuses on invalid env. Local run: `node --env-file=apps/backend/.env apps/backend/dist/main.js`. The local `.env` needs `FRONTEND_ORIGIN` (and `NODE_ENV=development` for an `http://localhost` origin). Render env needs no changes, but `FRONTEND_ORIGIN` must have no trailing slash.

## Next

1.5 (CORS, HTTP hardening, logging, error filter), then 1.6 onward.

## Environment

- Windows, PowerShell 5.
- Node 24.4 locally; Render uses Node 22. pnpm 10.34.9.
- gitleaks 8.30.1 at `C:/Users/ASUS/AppData/Local/Programs/gitleaks` (repo git config `sanitarium.gitleaksPath` is set).
- uv 0.13.9 at `D:/Tools/uv/bin`.
- Playwright Chromium is installed into `node_modules`. Run the export gate locally with `PLAYWRIGHT_BROWSERS_PATH=0`.
- The VPN blocks Postgres port 5432, so migrations cannot run against Neon locally. The runtime adapter (WebSocket on 443) works.
- Docker is available. The local integration DB uses `TEST_DB_PORT=15432` and `TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:15432/sanitarium_test` (ports 5432 and 55432 refuse to bind). Commands: `pnpm db:test:up`, `pnpm test:integration`, `pnpm db:test:down`.
- Disk: C: about 7 GB free, D: about 1.8 GB free.

## Kiro usage so far (for the write-up, task 6.6)

- Spec workflow (requirements, design, tasks).
- Five steering files, all always included.
- Three File Save hooks as command actions via `scripts/hooks/on-save.mjs`. Per Kiro docs, File Save hooks fire on agent saves, not user saves, and agent actions inject prompts and cost turns.
- fetch MCP server in `.kiro/settings/mcp.json`. Used to read Gemini rate-limit docs, Kiro hook docs, Render Blueprint docs and the Neon Prisma guide. It found the D-7 timeout hint and confirmed that Gemini RPD resets at midnight Pacific and that limits are per project.
- Custom agents `security-review` and `qa-journey` are planned for task 2.32 (not created yet).
- No Powers installed. No Crew.
- Evidence notes live in `docs/kiro-evidence/`.

## Open follow-ups

- Read the Gemini free-tier RPM and RPD for `gemini-2.5-flash` in Google AI Studio (gate V-4).
- Check whether `gemini-2.5-flash` is still a current model.
- The design should state that Gemini limits apply per project.
- Social Blitz and Blog bonus prizes are optional; posts must go out before Dec 4.
- Phase 4 needs the V-4 fetch check of Gemini docs before task 4.1.

## User preferences

- Concise answers. Explain new tools simply.
- The user wants to keep learning: after each step, explain briefly what was done and why (one or two plain sentences on the concept).
- The user does the Render, Neon and GitHub console clicks.
- Agents cannot write `.kiro/settings/`; the user must.
- Never print secrets.
