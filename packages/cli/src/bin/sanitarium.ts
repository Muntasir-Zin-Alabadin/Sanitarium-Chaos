#!/usr/bin/env node
// Process entry point for the `sanitarium` command.
//
// Subcommands:
//   sanitarium examine <url> [--method POST] [--body '{"k":"v"}']
//       [--header "Key: Value"] (repeatable) [--replay-crash]

import { ArgError, parseExamineArgs } from '../args.js';
import { examine, replayMorgue } from '../examine.js';
import { formatReplayReport, formatReport } from '../report.js';
import { nodeMorgueFs, type MorgueStore } from '../morgue.js';
import { type FetchLike } from '../http.js';

const USAGE = [
  'Usage: sanitarium examine <url> [options]',
  '',
  'Options:',
  '  --method <verb>        HTTP method (default: POST)',
  '  --body <json>          JSON object request body (default: {})',
  '  --header "Key: Value"  Request header (repeatable)',
  '  --replay-crash         Re-send any payload that caused a server crash',
].join('\n');

async function main(argv: readonly string[]): Promise<number> {
  const [subcommand, ...rest] = argv;

  if (subcommand === undefined || subcommand === '--help' || subcommand === '-h') {
    process.stdout.write(`${USAGE}\n`);
    return subcommand === undefined ? 2 : 0;
  }

  if (subcommand !== 'examine') {
    process.stderr.write(`Unknown command: ${subcommand}\n\n${USAGE}\n`);
    return 2;
  }

  let options;
  try {
    options = parseExamineArgs(rest);
  } catch (err) {
    if (err instanceof ArgError) {
      process.stderr.write(`${err.message}\n\n${USAGE}\n`);
      return 2;
    }
    throw err;
  }

  const morgue: MorgueStore = { fs: nodeMorgueFs, dir: process.cwd() };
  const deps = { fetch: fetch as unknown as FetchLike, now: () => Date.now(), morgue };

  if (options.replayCrash) {
    const replay = await replayMorgue(deps);
    process.stdout.write(`${formatReplayReport(replay)}\n`);
    return replay.stillCrashing > 0 ? 1 : 0;
  }

  const report = await examine(options, deps);
  process.stdout.write(`${formatReport(report)}\n`);

  // Exit non-zero when a server crash was observed, so scripts can gate on it.
  return report.crashCount > 0 ? 1 : 0;
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err: unknown) => {
    process.stderr.write(`Unexpected error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
