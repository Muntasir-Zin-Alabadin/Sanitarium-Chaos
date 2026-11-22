// Runs scripts/render-flatline-mock.tsx (task 5.20) through Next's SWC transform and the
// tsconfig paths. Separate from jest.config.cjs so `pnpm test:unit` never writes the mock.
const path = require('node:path');
const nextJest = require('next/jest.js');

const rootDir = path.resolve(__dirname, '..');
const createJestConfig = nextJest({ dir: rootDir });

/** @type {import('jest').Config} */
const config = {
  displayName: 'mock',
  rootDir,
  testEnvironment: 'node',
  roots: ['<rootDir>/scripts'],
  testMatch: ['<rootDir>/scripts/render-flatline-mock.tsx'],
};

module.exports = createJestConfig(config);
