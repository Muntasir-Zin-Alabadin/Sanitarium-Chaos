// Backend Jest projects (design 8.1, 8.2):
//   backend:unit         src/**/*.test.ts and test/**/*.test.ts, no database
//   backend:integration  test/**/*.int.test.ts against PostgreSQL 16 (TEST_DATABASE_URL);
//                        each file gets a fresh database migrated with `prisma migrate deploy`
// Select one with `jest --selectProjects backend:unit` (see package.json scripts).

/** @type {import('jest').Config} */
const shared = {
  rootDir: __dirname,
  testEnvironment: 'node',
  transform: {
    // tsconfig.jest.json: isolatedModules makes ts-jest transpile per file (`pnpm typecheck`
    // type-checks), and module commonjs turns `import()` (used by the generated Prisma
    // client to load its query compiler) into require(), which Jest's CJS runtime supports
    // without --experimental-vm-modules.
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.jest.json' }],
  },
  // NodeNext sources (and the generated Prisma client) import `./x.js`; resolve to `./x.ts`.
  moduleNameMapper: { '^(\\.{1,2}/.*)\\.js$': '$1' },
  setupFilesAfterEnv: ['<rootDir>/jest.setup.cjs'],
};

/** @type {import('jest').Config} */
module.exports = {
  projects: [
    {
      ...shared,
      displayName: 'backend:unit',
      roots: ['<rootDir>/src', '<rootDir>/test'],
      testMatch: ['**/*.test.ts'],
      testPathIgnorePatterns: ['/node_modules/', '\\.int\\.test\\.ts$'],
    },
    {
      ...shared,
      displayName: 'backend:integration',
      roots: ['<rootDir>/test'],
      testMatch: ['**/*.int.test.ts'],
      // `testTimeout` is not a per-project option; the setup file raises the default.
      setupFilesAfterEnv: [...shared.setupFilesAfterEnv, '<rootDir>/test/integration.setup.cjs'],
    },
  ],
};
