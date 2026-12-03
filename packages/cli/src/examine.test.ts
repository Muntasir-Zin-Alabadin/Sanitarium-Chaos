import { examine, examineExitCode, rebaseUrl, replayExitCode, replayMorgue } from './examine.js';
import { formatReport } from './report.js';
import type { ExamineOptions } from './args.js';
import type { FetchLike } from './http.js';
import type { MorgueFs, MorgueStore } from './morgue.js';

const baseOptions: ExamineOptions = {
  url: 'https://example.com/api',
  method: 'POST',
  body: { username: 'alice' },
  headers: {},
  replayCrash: false,
};

/** A fetch that maps a request body to a fixed status via a classifier function. */
function statusByBody(statusFor: (body: Record<string, unknown>) => number): FetchLike {
  return async (_url, init) => ({ status: statusFor(JSON.parse(init.body ?? '{}')) });
}

/** An in-memory morgue file so tests never touch the disk. */
function memoryMorgue(): { store: MorgueStore; files: Map<string, string> } {
  const files = new Map<string, string>();
  const fs: MorgueFs = {
    readText: (path) => files.get(path) ?? null,
    writeText: (path, text) => void files.set(path, text),
  };
  return { store: { fs, dir: '/tmp' }, files };
}

describe('examine', () => {
  it('sends the baseline plus nine adversarial payloads', async () => {
    let calls = 0;
    const fetch = statusByBody(() => {
      calls += 1;
      return calls === 1 ? 200 : 400;
    });
    const report = await examine(baseOptions, { fetch, now: () => 0 });
    expect(calls).toBe(10);
    expect(report.adversarial).toHaveLength(9);
    expect(report.crashCount).toBe(0);
    expect(report.baseline.classification).toBeNull();
    expect(report.baseline.note).toBe('BASELINE OK');
    expect(report.baselineFailed).toBe(false);
    expect(formatReport(report)).not.toContain('WARNING');
    expect(examineExitCode(report)).toBe(0);
  });

  it('warns and exits 3 when the baseline fails without a crash', async () => {
    const fetch = statusByBody(() => 409);
    const report = await examine(baseOptions, { fetch, now: () => 0 });
    expect(report.baseline.note).toBe('BASELINE FAILED');
    expect(report.baselineFailed).toBe(true);
    expect(formatReport(report)).toContain(
      'WARNING: the baseline request failed (status 409). Results below may reflect the failed baseline, not input validation. Fix the baseline (valid body, unique data, auth header) and run again.',
    );
    expect(examineExitCode(report)).toBe(3);
  });

  it('keeps exit 1 and still saves crashes when the baseline failed', async () => {
    const fetch = statusByBody((body) => (body['isAdmin'] === true ? 500 : 409));
    const { store } = memoryMorgue();
    const report = await examine(baseOptions, { fetch, now: () => 0, morgue: store });
    expect(report.baselineFailed).toBe(true);
    expect(report.savedToMorgue).toBe(1);
    expect(examineExitCode(report)).toBe(1);
  });

  it('classifies 5xx adversarial responses as crashes and notes a failed baseline', async () => {
    // Baseline (username present) crashes, mass assignment also crashes.
    const fetch = statusByBody((body) => (body['isAdmin'] === true ? 500 : 400));
    const report = await examine(baseOptions, { fetch, now: () => 0 });
    expect(report.crashCount).toBe(1);
    const massAssign = report.adversarial.find((p) => p.category === 'MASS_ASSIGNMENT');
    expect(massAssign?.classification).toBe('UNEXPECTED_CRASH');
  });

  it('writes crashing payloads to the morgue, deduped by category + url', async () => {
    const fetch = statusByBody((body) => (body['isAdmin'] === true ? 500 : 400));
    const { store, files } = memoryMorgue();
    const report = await examine(baseOptions, { fetch, now: () => 0, morgue: store });
    expect(report.savedToMorgue).toBe(1);
    // Re-running does not duplicate the entry.
    await examine(baseOptions, { fetch, now: () => 0, morgue: store });
    const saved = JSON.parse([...files.values()][0] as string) as unknown[];
    expect(saved).toHaveLength(1);
    expect((saved[0] as { category: string }).category).toBe('MASS_ASSIGNMENT');
  });

  it('shows and saves only origin + path and prints a note when a query was dropped', async () => {
    const fetch = statusByBody((body) => (body['isAdmin'] === true ? 500 : 400));
    const { store, files } = memoryMorgue();
    const report = await examine(
      { ...baseOptions, url: 'https://example.com/api?key=secret#frag' },
      { fetch, now: () => 0, morgue: store },
    );
    expect(report.url).toBe('https://example.com/api');
    expect(report.queryDropped).toBe(true);
    const text = formatReport(report);
    expect(text).toContain('query string not saved or shown');
    expect(text).not.toContain('secret');
    expect([...files.values()][0]).not.toContain('secret');
  });

  it('records transport errors as probes without a classification', async () => {
    const fetch: FetchLike = async () => {
      throw new Error('boom');
    };
    const report = await examine(baseOptions, { fetch, now: () => 0 });
    expect(report.baseline.error).toBe('Error');
    expect(report.baseline.classification).toBeNull();
    expect(report.baseline.note).toBe('BASELINE FAILED');
    expect(report.crashCount).toBe(0);
  });
});

describe('replayMorgue', () => {
  it('reports FIXED when a saved payload no longer crashes and STILL CRASHING otherwise', async () => {
    const { store, files } = memoryMorgue();
    const now = () => Date.parse('2026-01-01T00:00:00Z');
    // Seed the morgue with exactly two crashes: mass assignment and the SQL canary.
    const crashFetch = statusByBody((body) =>
      body['isAdmin'] === true || body['username'] === "' OR '1'='1" ? 500 : 400,
    );
    await examine(baseOptions, { fetch: crashFetch, now, morgue: store });
    expect(JSON.parse([...files.values()][0] as string)).toHaveLength(2);

    // Now the target is "fixed" for mass assignment but still crashes on the SQL canary.
    const mixedFetch = statusByBody((body) => (body['username'] === "' OR '1'='1" ? 500 : 200));
    const report = await replayMorgue({ fetch: mixedFetch, now, morgue: store });
    expect(report.replays).toHaveLength(2);
    expect(report.stillCrashing).toBe(1);
    expect(report.replays.some((r) => r.verdict === 'FIXED')).toBe(true);
    expect(report.replays.some((r) => r.verdict === 'STILL CRASHING')).toBe(true);
  });

  it('reports UNREACHABLE on a transport error', async () => {
    const { store } = memoryMorgue();
    const now = () => 0;
    const crashFetch = statusByBody((body) => (body['isAdmin'] === true ? 500 : 400));
    await examine(baseOptions, { fetch: crashFetch, now, morgue: store });
    const report = await replayMorgue({
      fetch: async () => {
        throw new Error('down');
      },
      now,
      morgue: store,
    });
    expect(report.replays[0]?.verdict).toBe('UNREACHABLE');
    expect(report.stillCrashing).toBe(0);
  });
});

describe('replay CI gate', () => {
  it('replays against --base-url + the saved path, without headers', async () => {
    expect(rebaseUrl('http://localhost:3000/api/login?x=1', 'http://ci:8080/')).toBe(
      'http://ci:8080/api/login?x=1',
    );
    const { store, files } = memoryMorgue();
    files.set(
      '/tmp/m.json',
      JSON.stringify([
        {
          category: 'MASS_ASSIGNMENT',
          method: 'POST',
          url: 'http://localhost:3000/api',
          body: { isAdmin: true },
          status: 500,
          savedAt: '2026-01-01T00:00:00Z',
        },
      ]),
    );
    const seen: { url: string; headers: unknown }[] = [];
    const fetch: FetchLike = async (url, init) => {
      seen.push({ url, headers: init.headers });
      return { status: 500 };
    };
    const report = await replayMorgue({
      fetch,
      now: () => 0,
      morgue: { ...store, file: '/tmp/m.json' },
      baseUrl: 'http://ci:8080',
    });
    expect(seen.map((s) => s.url)).toEqual(['http://ci:8080/api']);
    expect(Object.keys(seen[0]?.headers as Record<string, string>)).toEqual(['content-type']);
    expect(report.replays[0]?.verdict).toBe('STILL CRASHING');
  });

  it('exits 1 on STILL CRASHING or UNREACHABLE, 0 on FIXED or an empty morgue', async () => {
    expect(replayExitCode({ replays: [], stillCrashing: 0, unreachable: 0 })).toBe(0);
    expect(replayExitCode({ replays: [], stillCrashing: 1, unreachable: 0 })).toBe(1);
    expect(replayExitCode({ replays: [], stillCrashing: 0, unreachable: 1 })).toBe(1);
    const { store } = memoryMorgue();
    const empty = await replayMorgue({
      fetch: async () => ({ status: 200 }),
      now: () => 0,
      morgue: store,
    });
    expect(replayExitCode(empty)).toBe(0);
  });
});
