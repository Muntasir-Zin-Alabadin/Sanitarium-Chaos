/* global jest */
// Runs before every integration test file (backend:integration project).
// Database round trips are slower than unit tests; hooks that create and migrate
// a database pass their own, longer timeout (see helpers/test-database.ts).
jest.setTimeout(30_000);
