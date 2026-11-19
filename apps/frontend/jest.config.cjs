// Frontend Jest project. next/jest compiles TS/TSX with Next's SWC and applies the
// tsconfig paths and next.config.ts. Component tests that need a DOM add a
// per-file `@jest-environment jsdom` docblock once jsdom is installed.
const nextJest = require('next/jest.js');

const createJestConfig = nextJest({ dir: __dirname });

/** @type {import('jest').Config} */
const config = {
  displayName: 'frontend',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  setupFilesAfterEnv: ['<rootDir>/jest.setup.cjs'],
};

module.exports = createJestConfig(config);
