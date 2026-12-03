#!/usr/bin/env node
// Process entry point for the `sanitarium` command.
//
// Subcommands:
//   sanitarium examine <url> [--method POST] [--body '{"k":"v"}']
//       [--header "Key: Value"] (repeatable) [--replay-crash]
//   sanitarium replay [--morgue <path>] [--base-url <url>]
//       CI regression gate: exit 1 when a saved payload still crashes or is unreachable.

import { resolve } from 'node:path';
import { ArgError, parseExamineArgs, parseReplayArgs } from '../args.js';
import { examine, examineExitCode, replayExitCode, replayMorgue } from '../examine.js';
import { formatReplayReport, formatReport } from '../report.js';
import { nodeMorgueFs, type MorgueStore } from '../morgue.js';
import { type FetchLike } from '../http.js';

const USAGE = [
  'Usage: npx sanitarium-cli examine <url> [options]',
  '       npx sanitarium-cli replay [--morgue <path>] [--base-url <url>]',
  '',
  'examine options:',
  '  --method <verb>        HTTP method (default: POST)',
  '  --body <json>          JSON object request body (default: {})',
  '  --header "Key: Value"  Request header (repeatable)',
  '  --replay-crash         Re-send any payload that caused a server crash',
  '',
  'replay options (CI gate; exit 1 if any payload still crashes or is unreachable):',
  '  --morgue <path>        Morgue file (default: ./.sanitarium-morgue.json)',
  '  --base-url <url>       Replay each saved path against this origin instead of its saved url',
].join('\n');

function usageError(err: unknown): number {
  if (err instanceof ArgError) {
    process.stderr.write(`${err.message}\n\n${USAGE}\n`);
    return 2;
  }
  throw err;
}

async function main(argv: readonly string[]): Promise<number> {
  const [subcommand, ...rest] = argv;

  if (subcommand === undefined || subcommand === '--help' || subcommand === '-h') {
    process.stdout.write(`${USAGE}\n`);
    return subcommand === undefined ? 2 : 0;
  }

  const fetchImpl = fetch as unknown as FetchLike;
  const now = (): number => Date.now();

  if (subcommand === 'replay') {
    let replayOptions;
    try {
      replayOptions = parseReplayArgs(rest);
    } catch (err) {
      return usageError(err);
    }
    const morgue: MorgueStore = {
      fs: nodeMorgueFs,
      dir: process.cwd(),
      ...(replayOptions.morguePath !== undefined
        ? { file: resolve(process.cwd(), replayOptions.morguePath) }
        : {}),
    };
    const replay = await replayMorgue({
      fetch: fetchImpl,
      now,
      morgue,
      ...(replayOptions.baseUrl !== undefined ? { baseUrl: replayOptions.baseUrl } : {}),
    });
    process.stdout.write(`${formatReplayReport(replay)}\n`);
    return replayExitCode(replay);
  }

  if (subcommand !== 'examine') {
    process.stderr.write(`Unknown command: ${subcommand}\n\n${USAGE}\n`);
    return 2;
  }

  let options;
  try {
    options = parseExamineArgs(rest);
  } catch (err) {
    return usageError(err);
  }

  const morgue: MorgueStore = { fs: nodeMorgueFs, dir: process.cwd() };
  const deps = { fetch: fetchImpl, now, morgue };

  if (options.replayCrash) {
    const replay = await replayMorgue(deps);
    process.stdout.write(`${formatReplayReport(replay)}\n`);
    return replayExitCode(replay);
  }

  const report = await examine(options, deps);
  process.stdout.write(`${formatReport(report)}\n`);

  // Exit 1 on a crash, 3 when the baseline failed without a crash, so scripts can gate on it.
  return examineExitCode(report);
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err: unknown) => {
    // Name only: messages can contain URLs or credentials.
    process.stderr.write(`Unexpected error: ${err instanceof Error ? err.name : 'Error'}\n`);
    process.exitCode = 1;
  });
