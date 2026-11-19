// Frontend ESLint flat config: Next.js rules plus the shared project rules
// from the root config (see ../../eslint.config.mjs).
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';
import { ignores, projectRules, restrictedSyntax } from '../../eslint.config.mjs';

// Req 16.5: model output, response bodies and stack traces render as text nodes only.
// The react plugin is registered by eslint-config-next for these files, so the rule
// block uses the same `files` pattern.
const noRawHtml = {
  files: ['**/*.{js,jsx,mjs,ts,tsx,mts,cts}'],
  rules: {
    'react/no-danger': 'error',
    // Belt and braces: react/no-danger only checks DOM elements by default; this
    // selector also catches the prop on custom components such as MUI's <Box>.
    'no-restricted-syntax': [
      'error',
      ...restrictedSyntax,
      {
        selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
        message: 'dangerouslySetInnerHTML is banned (Req 16.5). Render text nodes instead.',
      },
    ],
  },
};

// Jest config and setup files are CommonJS.
const commonJs = {
  files: ['**/*.cjs'],
  languageOptions: { sourceType: 'commonjs' },
  rules: { '@typescript-eslint/no-require-imports': 'off' },
};

const config = [ignores, ...nextVitals, ...nextTs, projectRules, noRawHtml, commonJs];

export default config;
