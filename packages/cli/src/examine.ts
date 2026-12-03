// The examine flow: baseline request, then nine adversarial payloads. Crashing
// payloads are saved to the morgue. `replayMorgue` re-sends saved payloads for
// `--replay-crash`. Kept separate from the process entry point
// (bin/sanitarium.ts) so it can be driven with an injected fetch and morgue.

import { sanitizeUrl, type ExamineOptions } from './args.js';
import type { Category } from './categories.js';
import {
  BASELINE_FAILED,
  BASELINE_OK,
  classify,
  classifyBaseline,
  type Classification,
} from './classify.js';
import { generatePayloads } from './payloads.js';
import { sendRequest, type FetchLike, type RequestOutcome } from './http.js';
import {
  mergeMorgue,
  readMorgue,
  writeMorgue,
  type MorgueEntry,
  type MorgueStore,
} from './morgue.js';

/** One recorded probe: the baseline or one adversarial category. */
export interface ProbeResult {
  readonly label: string;
  readonly category: Category | null;
  readonly status: number | null;
  readonly error: string | null;
  readonly durationMs: number;
  readonly classification: Classification | null;
  /** Extra row text, e.g. "BASELINE FAILED". */
  readonly note: string | null;
}

/** The full report of one examine run. */
export interface ExamineReport {
  /** Origin + path only; the query string and fragment are never shown or saved. */
  readonly url: string;
  /** True when a query string or fragment was dropped from `url`. */
  readonly queryDropped: boolean;
  readonly method: string;
  readonly baseline: ProbeResult;
  readonly adversarial: ProbeResult[];
  readonly crashCount: number;
  /** IMPROPER_VALIDATION plus SUSPICIOUS_ACCEPTANCE results. */
  readonly anomalyCount: number;
  /** Crashing payloads written to the morgue in this run. */
  readonly savedToMorgue: number;
  /** True when the baseline did not return 2xx (or the request failed). */
  readonly baselineFailed: boolean;
}

/** Exit code of an examine run: 1 on a crash, 3 on a failed baseline without a crash, else 0. */
export function examineExitCode(report: ExamineReport): number {
  if (report.crashCount > 0) return 1;
  return report.baselineFailed ? 3 : 0;
}

export interface ExamineDeps {
  readonly fetch: FetchLike;
  readonly now: () => number;
  readonly timeoutMs?: number;
  /** Where crashing payloads are saved. Omitted: nothing is saved. */
  readonly morgue?: MorgueStore;
}

/** One replayed morgue entry and whether the crash is gone. */
export interface ReplayResult {
  readonly category: string;
  readonly url: string;
  readonly method: string;
  readonly status: number | null;
  readonly error: string | null;
  readonly durationMs: number;
  readonly verdict: 'FIXED' | 'STILL CRASHING' | 'UNREACHABLE';
}

/** The result of a `--replay-crash` run. */
export interface ReplayReport {
  readonly replays: ReplayResult[];
  readonly stillCrashing: number;
  readonly unreachable: number;
}

/**
 * Point a saved url at another origin: `<baseUrl>` + the entry's path and query.
 * A base path prefix is kept (`https://ci.example/app` + `/login`). An entry url
 * that does not parse is returned unchanged, so the replay reports it UNREACHABLE.
 */
export function rebaseUrl(entryUrl: string, baseUrl: string): string {
  let entry: URL;
  try {
    entry = new URL(entryUrl);
  } catch {
    return entryUrl;
  }
  return `${baseUrl.replace(/\/+$/, '')}${entry.pathname}${entry.search}`;
}

/** CI gate exit code: 1 when any saved payload still crashes or is unreachable, else 0. */
export function replayExitCode(report: ReplayReport): number {
  return report.stillCrashing > 0 || report.unreachable > 0 ? 1 : 0;
}

function adversarialProbe(category: Category, outcome: RequestOutcome): ProbeResult {
  if (!outcome.ok) {
    return {
      label: category,
      category,
      status: null,
      error: outcome.error,
      durationMs: outcome.durationMs,
      classification: null,
      note: null,
    };
  }
  return {
    label: category,
    category,
    status: outcome.status,
    error: null,
    durationMs: outcome.durationMs,
    classification: classify(outcome.status, category),
    note: null,
  };
}

function baselineProbe(outcome: RequestOutcome): ProbeResult {
  if (!outcome.ok) {
    return {
      label: 'baseline',
      category: null,
      status: null,
      error: outcome.error,
      durationMs: outcome.durationMs,
      classification: null,
      note: BASELINE_FAILED,
    };
  }
  const { classification, note } = classifyBaseline(outcome.status);
  return {
    label: 'baseline',
    category: null,
    status: outcome.status,
    error: null,
    durationMs: outcome.durationMs,
    classification,
    note,
  };
}

const ANOMALY_CLASSES: ReadonlySet<Classification> = new Set<Classification>([
  'IMPROPER_VALIDATION',
  'SUSPICIOUS_ACCEPTANCE',
]);

/**
 * Run the examination: send the baseline, then every adversarial payload in
 * order. Any payload whose response is a crash (status >= 500) is saved to the
 * morgue (deduped by category + url) when a morgue store is provided.
 */
export async function examine(options: ExamineOptions, deps: ExamineDeps): Promise<ExamineReport> {
  const send = (body: Record<string, unknown>): Promise<RequestOutcome> =>
    sendRequest(options.url, options.method, options.headers, body, deps);

  const baseline = baselineProbe(await send(options.body));

  const shown = sanitizeUrl(options.url);
  const payloads = generatePayloads(options.body);
  const adversarial: ProbeResult[] = [];
  const crashed: MorgueEntry[] = [];
  const savedAt = new Date(deps.now()).toISOString();
  for (const payload of payloads) {
    const outcome = await send(payload.body);
    const probe = adversarialProbe(payload.category, outcome);
    adversarial.push(probe);
    if (probe.classification === 'UNEXPECTED_CRASH' && probe.status !== null) {
      crashed.push({
        category: payload.category,
        method: options.method,
        url: shown.url,
        body: payload.body,
        status: probe.status,
        savedAt,
      });
    }
  }

  let savedToMorgue = 0;
  if (deps.morgue !== undefined && crashed.length > 0) {
    const merged = mergeMorgue(readMorgue(deps.morgue), crashed);
    writeMorgue(deps.morgue, merged);
    savedToMorgue = crashed.length;
  }

  const crashCount = adversarial.filter((p) => p.classification === 'UNEXPECTED_CRASH').length;
  const anomalyCount = adversarial.filter(
    (p) => p.classification !== null && ANOMALY_CLASSES.has(p.classification),
  ).length;

  return {
    url: shown.url,
    queryDropped: shown.dropped,
    method: options.method,
    baseline,
    adversarial,
    crashCount,
    anomalyCount,
    savedToMorgue,
    baselineFailed: baseline.note !== BASELINE_OK,
  };
}

/**
 * Replay every saved payload in the morgue to its own url, or to `baseUrl` +
 * its path when `baseUrl` is set. A payload that no longer returns a crash is
 * FIXED; one that still returns status >= 500 is STILL CRASHING; a transport
 * failure is UNREACHABLE. No headers are sent (the morgue never stores them).
 */
export async function replayMorgue(
  deps: ExamineDeps & { morgue: MorgueStore; baseUrl?: string },
): Promise<ReplayReport> {
  const entries = readMorgue(deps.morgue);
  const replays: ReplayResult[] = [];
  for (const entry of entries) {
    const url = deps.baseUrl === undefined ? entry.url : rebaseUrl(entry.url, deps.baseUrl);
    const outcome = await sendRequest(url, entry.method, {}, entry.body, deps);
    if (!outcome.ok) {
      replays.push({
        category: entry.category,
        url,
        method: entry.method,
        status: null,
        error: outcome.error,
        durationMs: outcome.durationMs,
        verdict: 'UNREACHABLE',
      });
      continue;
    }
    replays.push({
      category: entry.category,
      url,
      method: entry.method,
      status: outcome.status,
      error: null,
      durationMs: outcome.durationMs,
      verdict: outcome.status >= 500 ? 'STILL CRASHING' : 'FIXED',
    });
  }
  const stillCrashing = replays.filter((r) => r.verdict === 'STILL CRASHING').length;
  const unreachable = replays.filter((r) => r.verdict === 'UNREACHABLE').length;
  return { replays, stillCrashing, unreachable };
}
