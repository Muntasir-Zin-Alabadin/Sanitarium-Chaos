// Render an ExamineReport (and a replay report) as a retro-clinical summary
// table for the terminal. Pure: returns a string. No color libraries; optional
// plain ANSI dim is guarded by `process.stdout.isTTY`.

import type { ExamineReport, ProbeResult, ReplayReport } from './examine.js';

const COLS = { test: 18, status: 8, class: 22, latency: 10 } as const;

function dim(text: string): string {
  return process.stdout.isTTY ? `\x1b[2m${text}\x1b[0m` : text;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'unknown host';
  }
}

function rule(): string {
  const width = COLS.test + COLS.status + COLS.class + COLS.latency + 3;
  return dim('-'.repeat(width));
}

function row(test: string, status: string, klass: string, latency: string): string {
  return [
    test.padEnd(COLS.test),
    status.padEnd(COLS.status),
    klass.padEnd(COLS.class),
    latency.padEnd(COLS.latency),
  ].join(' ');
}

function probeRow(probe: ProbeResult): string {
  const test = probe.category ?? probe.label;
  const status = probe.status !== null ? String(probe.status) : 'ERR';
  const klass = probe.classification ?? probe.note ?? probe.error ?? 'OBSERVED';
  return row(test, status, klass, `${probe.durationMs} ms`);
}

/** Footer warning shown when the baseline request did not succeed. */
export function baselineWarning(status: number | null): string {
  const shown = status !== null ? `status ${status}` : 'no response';
  return (
    `WARNING: the baseline request failed (${shown}). Results below may reflect the failed ` +
    'baseline, not input validation. Fix the baseline (valid body, unique data, auth header) and run again.'
  );
}

/** Build the full summary table for one examine run. */
export function formatReport(report: ExamineReport): string {
  const lines: string[] = [];
  lines.push(dim(`SANITARIUM FIELD REPORT  ${report.method} ${report.url}`));
  if (report.queryDropped) {
    lines.push(dim('query string not saved or shown'));
  }
  lines.push(rule());
  lines.push(dim(row('TEST', 'STATUS', 'CLASS', 'LATENCY')));
  lines.push(rule());
  lines.push(probeRow(report.baseline));
  for (const probe of report.adversarial) {
    lines.push(probeRow(probe));
  }
  lines.push(rule());
  const morgue = report.savedToMorgue > 0 ? `; ${report.savedToMorgue} saved to morgue` : '';
  lines.push(`${report.crashCount} crash(es), ${report.anomalyCount} anomaly(ies)${morgue}.`);
  if (report.baselineFailed) {
    lines.push(baselineWarning(report.baseline.status));
  }
  return lines.join('\n');
}

/** Build the summary table for a `--replay-crash` run. */
export function formatReplayReport(report: ReplayReport): string {
  const lines: string[] = [];
  lines.push(dim('SANITARIUM MORGUE REPLAY'));
  const hosts = [...new Set(report.replays.map((r) => hostOf(r.url)))];
  if (hosts.length > 0) {
    lines.push(dim(`Replays go to: ${hosts.join(', ')}`));
  }
  lines.push(rule());
  lines.push(dim(row('TEST', 'STATUS', 'VERDICT', 'LATENCY')));
  lines.push(rule());
  if (report.replays.length === 0) {
    lines.push('Morgue empty; nothing to replay.');
    return lines.join('\n');
  }
  for (const replay of report.replays) {
    lines.push(
      row(
        replay.category,
        replay.status !== null ? String(replay.status) : 'ERR',
        replay.verdict,
        `${replay.durationMs} ms`,
      ),
    );
  }
  lines.push(rule());
  if (report.stillCrashing === 0 && report.unreachable === 0) {
    lines.push('No saved payload still crashes.');
  } else {
    lines.push(
      `${report.stillCrashing} payload(s) still crashing, ${report.unreachable} unreachable.`,
    );
  }
  return lines.join('\n');
}
