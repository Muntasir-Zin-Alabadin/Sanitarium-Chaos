// Fails on the word "real" in Frontend strings (Req 37.8, steering product.md and ui-ux.md).
// The project rule is stricter than Req 37.8: no Frontend string may contain the
// whole word "real" (case-insensitive). Words such as "really" or "realistic" are fine.
// Uses the TypeScript parser so comments and identifiers are not flagged; only JSX
// text and string or template literals are checked. Test files are excluded.
//
// Usage: node scripts/checks/check-ui-strings.mjs [--root <dir>]
//   Default root: apps/frontend/src.
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { REPO_ROOT, finish, parseArgs, rel, walk } from './lib.mjs';

const WORD = /\breal\b/i;
const SCRIPT_KINDS = {
  '.ts': ts.ScriptKind.TS,
  '.mts': ts.ScriptKind.TS,
  '.cts': ts.ScriptKind.TS,
  '.tsx': ts.ScriptKind.TSX,
  '.js': ts.ScriptKind.JS,
  '.mjs': ts.ScriptKind.JS,
  '.cjs': ts.ScriptKind.JS,
  '.jsx': ts.ScriptKind.JSX,
};
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
const EXCLUDED_DIRS = new Set([
  'node_modules',
  '.next',
  'out',
  'dist',
  '__tests__',
  '__fixtures__',
]);

const args = parseArgs();
const root = path.resolve(String(args.root ?? path.join(REPO_ROOT, 'apps', 'frontend', 'src')));
const files = walk(
  root,
  (name) => path.extname(name) in SCRIPT_KINDS && !TEST_FILE.test(name),
  EXCLUDED_DIRS,
);

const violations = [];
for (const file of files) {
  const text = fs.readFileSync(file, 'utf8');
  const source = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    SCRIPT_KINDS[path.extname(file)],
  );
  visit(source);

  function visit(node) {
    const value = stringValue(node);
    if (value !== undefined && WORD.test(value)) {
      // getStart() skips leading trivia, so the position points at the string itself.
      const start = node.getStart(source);
      const { line, character } = source.getLineAndCharacterOfPosition(start);
      const snippet = value.trim().replace(/\s+/g, ' ').slice(0, 60);
      violations.push({
        file,
        line: line + 1,
        col: character + 1,
        message: `the word "real" is not allowed in Frontend strings (Req 37.8): "${snippet}"`,
      });
    }
    ts.forEachChild(node, visit);
  }
}

finish(
  'ui-strings',
  `${files.length} source file(s) under ${rel(root)} (tests excluded)`,
  violations,
);

/** Text of JSX text and string-like literal nodes, otherwise undefined. */
function stringValue(node) {
  switch (node.kind) {
    case ts.SyntaxKind.JsxText:
    case ts.SyntaxKind.StringLiteral:
    case ts.SyntaxKind.NoSubstitutionTemplateLiteral:
    case ts.SyntaxKind.TemplateHead:
    case ts.SyntaxKind.TemplateMiddle:
    case ts.SyntaxKind.TemplateTail:
      return node.text;
    default:
      return undefined;
  }
}
