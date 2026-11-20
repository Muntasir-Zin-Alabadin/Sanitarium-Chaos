// Shared contracts for Sanitarium Chaos.
// This package is bundled into the browser: keep it free of Node-only code
// (no fs, path, process, Buffer, crypto from 'node:crypto', and so on).

/** Display name of the facility, shared by the Frontend and the Backend. */
export const FACILITY_NAME = 'Sanitarium Chaos';

/** Version of the shared contracts package. */
export const CONTRACTS_VERSION = '0.0.0';

export * from './constants';
export * from './enums';
export * from './errors';
export * from './execution-mode';
export * from './gen-source';
export * from './json';
export * from './schemas';
export * from './session-token';
export * from './views';
