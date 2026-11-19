// Minimal valid backend environment for tests (excluded from the build by tsconfig.build.json).
// URLs carry no credentials (gitleaks flags `user:pass@`).
export const MINIMAL_TEST_ENV: Readonly<Record<string, string>> = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://localhost:5432/sanitarium_test',
  DATABASE_URL_UNPOOLED: 'postgresql://localhost:5432/sanitarium_test',
  FRONTEND_ORIGIN: 'http://localhost:3000',
};
