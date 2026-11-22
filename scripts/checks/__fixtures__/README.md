# Self-test fixtures for scripts/checks

Used only by `pnpm check:selftest` (scripts/checks/selftest.mjs). Each checker runs
against `<check>/bad` (must fail with the expected violation count) and `<check>/good`
(must pass). The files under `bad/` contain violations on purpose.

This folder is excluded from the real scans, ESLint and Prettier. It contains no
secret-looking values: the bad samples for `out-secrets` and `env-example` are generated
at runtime by selftest.mjs, so gitleaks has nothing to flag here.
