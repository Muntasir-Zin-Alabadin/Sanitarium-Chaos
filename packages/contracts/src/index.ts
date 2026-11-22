// Shared contracts for Sanitarium Chaos.
// This package is bundled into the browser: keep it free of Node-only code
// (no fs, path, process, Buffer, crypto from 'node:crypto', and so on).

// Must stay the first import: sets Zod `jitless` before any schema below is built, so
// the browser never runs Zod's `new Function` probe under the CSP (task 1.20).
import './zod-config';

/** Display name of the facility, shared by the Frontend and the Backend. */
export const FACILITY_NAME = 'Sanitarium Chaos';

/** Version of the shared contracts package. */
export const CONTRACTS_VERSION = '0.0.0';

export * from './constants';
export * from './decay';
export * from './ekg';
export * from './enums';
export * from './errors';
export * from './execution-mode';
export * from './gen-source';
export * from './journey';
export * from './json';
export * from './schemas';
export * from './session-token';
export * from './views';
export * from './whispers';
export * from './zod-config';
