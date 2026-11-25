// Adversarial payload categories.
//
// These names mirror the `TestCategory` enum in @sanitarium/contracts. They are
// redefined locally so the CLI stays a self-contained Node tool with no runtime
// dependencies (the contracts package pulls in Zod and browser-safe module
// resolution the CLI does not need). Keep this list in sync with the contracts
// enum: nine categories, one adversarial payload per category.

export const CATEGORIES = [
  'MISSING_REQUIRED',
  'NULL_VALUE',
  'TYPE_MISMATCH',
  'NEGATIVE_VALUE',
  'BOUNDARY_VALUE',
  'NESTED_OBJECT',
  'OVERSIZED_INPUT',
  'MASS_ASSIGNMENT',
  'SQL_CANARY',
] as const;

export type Category = (typeof CATEGORIES)[number];
