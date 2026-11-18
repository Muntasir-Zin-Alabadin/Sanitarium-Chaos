# Sanitarium Chaos

Sanitarium Chaos is AI-assisted API resilience testing and forensic remediation, presented as a fictional haunted medical research facility. You admit a demo Patient (an API endpoint), run an Examination of generated test cases, read the Autopsy of a failure, apply a Treatment, and verify the cure. Demo_Lab results come from a controlled in-process simulation inside the Backend, not from tests against live third-party systems.

**Status: under construction.** This README is a stub. Install, run, environment, migration and test documentation will be completed as the features land.

## Monorepo layout

```
packages/contracts   Shared constants, schemas and pure functions (browser-safe)
apps/backend         NestJS API on Express
apps/frontend        Next.js App Router, static export to apps/frontend/out
.env.example         Environment variable names with placeholder values
```

## Prerequisites

- Node.js 22 (22.12 or newer)
- pnpm 10 (`corepack enable` picks up the version pinned in `package.json`)

## Quick commands

```sh
pnpm install          # install dependencies (also builds packages/contracts)
pnpm build            # build contracts, backend and frontend
pnpm typecheck        # strict TypeScript checks in every package
pnpm lint             # ESLint
pnpm test             # Jest
pnpm --filter backend start:prod   # run the built Backend (node dist/main.js)
pnpm --filter frontend dev         # Frontend dev server
```

Copy `.env.example` to `.env` and replace the placeholders with your own values. Never commit `.env`.

## License

[MIT](LICENSE)
