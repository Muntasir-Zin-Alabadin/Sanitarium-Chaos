// Root ESLint flat config.
// Used directly by packages/contracts and apps/backend (ESLint looks up the
// nearest config from the working directory). apps/frontend has its own
// eslint.config.mjs that adds the Next.js rules and reuses `projectRules`.
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export const ignores = {
  ignores: [
    '**/node_modules/**',
    '**/dist/**',
    '**/.next/**',
    '**/out/**',
    '**/coverage/**',
    '**/next-env.d.ts',
    'apps/backend/src/generated/**',
    '.kiro/**',
    'scripts/checks/__fixtures__/**',
  ],
};

// Session-level advisory locks are forbidden (Req 4.4): only pg_advisory_xact_lock(
// and pg_try_advisory_xact_lock( are allowed. scripts/checks/check-advisory-locks.mjs
// is the authoritative check (it also covers .sql and .prisma files and comments);
// this rule gives the same feedback in the editor for string and template literals.
const SESSION_ADVISORY_LOCK = '/pg_(try_)?advisory_lock(_shared)?\\s*\\(/i';
const SESSION_ADVISORY_LOCK_MESSAGE =
  'Session-level advisory locks are forbidden (Req 4.4). Use pg_advisory_xact_lock( or pg_try_advisory_xact_lock(.';

// `no-restricted-syntax` entries shared by every package. A config that sets
// `no-restricted-syntax` again replaces this list, so extend it by spreading it
// (see apps/frontend/eslint.config.mjs).
export const restrictedSyntax = [
  { selector: `Literal[value=${SESSION_ADVISORY_LOCK}]`, message: SESSION_ADVISORY_LOCK_MESSAGE },
  {
    selector: `TemplateElement[value.raw=${SESSION_ADVISORY_LOCK}]`,
    message: SESSION_ADVISORY_LOCK_MESSAGE,
  },
];

// Project-specific rules shared by every package. The other static checks
// (no axios in the backend, NEXT_PUBLIC_ names, no "real" in UI strings, out/
// secrets) are Node scripts in scripts/checks/ because they cover non-JS files.
// Keep this block plugin-free so apps/frontend can reuse it next to the
// Next.js configs without redefining plugins.
export const projectRules = {
  rules: {
    eqeqeq: ['error', 'always'],
    'no-console': 'off',
    'no-restricted-syntax': ['error', ...restrictedSyntax],
  },
};

export default tseslint.config(
  ignores,
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.node },
    },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: { sourceType: 'commonjs' },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    files: ['**/*.test.ts', '**/*.spec.ts', '**/test/**/*.ts'],
    languageOptions: { globals: { ...globals.jest } },
  },
  projectRules,
);
