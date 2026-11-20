// Local convenience wrapper (no shell env syntax needed on Windows PowerShell 5).
// Sets two variables ONLY when they are unset, then runs the given task:
//   NEXT_PUBLIC_API_BASE_URL=https://example.invalid  (placeholder origin for local builds)
//   PLAYWRIGHT_BROWSERS_PATH=0                        (browsers installed inside node_modules)
// CI and Render set their own values, so this never changes production behavior.
//
// Usage: node scripts/with-local-env.mjs build | gate
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...process.env };
env.NEXT_PUBLIC_API_BASE_URL ??= 'https://example.invalid';
env.PLAYWRIGHT_BROWSERS_PATH ??= '0';

const task = process.argv[2];
const nextBin = createRequire(path.join(appDir, 'package.json')).resolve('next/dist/bin/next');
const commands = {
  build: [nextBin, 'build'],
  gate: [path.join(appDir, 'gate', 'check-export.mjs')],
};
const args = commands[task];
if (args === undefined) {
  console.error(`unknown task "${task}"; use one of: ${Object.keys(commands).join(', ')}`);
  process.exit(2);
}
const result = spawnSync(process.execPath, args, { cwd: appDir, env, stdio: 'inherit' });
process.exit(result.status ?? 1);
