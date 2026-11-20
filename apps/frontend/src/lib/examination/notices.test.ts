import { ApiError } from '@/lib/api/api-error';
import {
  limitNoticeFromError,
  limitNoticeText,
  pollNoticeText,
  resendNoticeText,
  waitText,
} from './notices';
import { startPolling } from './polling';

const httpError = (status: number, body: Record<string, unknown>, retryAfterSeconds?: number) =>
  new ApiError({
    kind: 'http',
    method: 'POST',
    path: '/examinations',
    status,
    error: { message: 'x', ...body } as never,
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
  });

describe('limitNoticeFromError', () => {
  it('maps 503 CAPACITY to a capacity notice that waits for Retry-After', () => {
    const error = httpError(
      503,
      {
        code: 'CAPACITY',
        limit: {
          scope: 'global',
          name: 'active_jobs',
          store: 'database',
          limit: 2,
          windowSeconds: 0,
        },
      },
      30,
    );
    const notice = limitNoticeFromError(error, 1000);
    expect(notice).toEqual({
      kind: 'CAPACITY',
      limitName: 'active_jobs',
      retryAfterSeconds: 30,
      retryAtMs: 31_000,
    });
    expect(limitNoticeText(notice!).lines[0]).toMatch(/^Every test-run slot/);
  });

  it('uses 30 s when a capacity rejection has no Retry-After', () => {
    expect(limitNoticeFromError(httpError(503, { code: 'CAPACITY' }), 0)?.retryAtMs).toBe(30_000);
  });

  it('shows the remaining executions and the reset time of the quota', () => {
    const error = httpError(
      429,
      {
        code: 'RATE_LIMITED',
        limit: {
          scope: 'session',
          name: 'session_execution_quota',
          store: 'database',
          limit: 300,
          windowSeconds: 86400,
          remaining: 4,
          resetsAt: '2026-11-22T10:00:00.000Z',
        },
      },
      3600,
    );
    const notice = limitNoticeFromError(error, 0)!;
    expect(notice).toMatchObject({ kind: 'QUOTA', remaining: 4, retryAfterSeconds: 3600 });
    const text = limitNoticeText(notice, (iso) => `<${iso}>`);
    expect(text.title).toBe('EXECUTION QUOTA USED UP');
    expect(text.lines).toEqual([
      'Executions left in this session: 4. An Examination needs up to 11.',
      'The quota resets at <2026-11-22T10:00:00.000Z>.',
      'A retry is available in about 60 min.',
    ]);
  });

  it('maps the request-window 429 to a rate notice and ignores other errors', () => {
    const window = httpError(429, { code: 'RATE_LIMITED' }, 12);
    expect(limitNoticeFromError(window, 0)).toMatchObject({ kind: 'RATE', retryAtMs: 12_000 });
    expect(limitNoticeFromError(httpError(409, { code: 'EXAMINATION_IN_PROGRESS' }), 0)).toBeNull();
    expect(limitNoticeFromError(httpError(503, { code: 'NOT_READY' }), 0)).toBeNull();
  });
});

describe('texts', () => {
  it('formats waits without a countdown', () => {
    expect([1, 45, 89, 90, 3600, 7200].map(waitText)).toEqual([
      '1 s',
      '45 s',
      '89 s',
      '2 min',
      '60 min',
      '2 h',
    ]);
  });

  it('describes the re-send and the polling state', () => {
    expect(resendNoticeText({ attempt: 2, delayMs: 3000 })).toContain('in about 3 s (re-send 2)');
    expect(pollNoticeText(startPolling('RUNNING', 0))?.title).toBe('EXAMINATION RUNNING');
    expect(pollNoticeText(startPolling('COMPLETED', 0))).toBeNull();
    const slowed = { ...startPolling('RUNNING', 0), slowdown: 'capacity' as const, delayMs: 6000 };
    expect(pollNoticeText(slowed)).toEqual({
      title: 'FACILITY AT CAPACITY',
      lines: ['The facility asked for fewer status checks.', 'Next check in about 6 s.'],
    });
    const stopped = { ...startPolling('COMPLETED', 0), stopReason: 'MAX_DURATION' as const };
    expect(pollNoticeText(stopped)?.lines[0]).toContain('after 150 s');
  });

  it('never uses the word "real"', () => {
    const all = [
      ...limitNoticeText({ kind: 'CAPACITY', retryAfterSeconds: 30, retryAtMs: 0 }).lines,
      ...limitNoticeText({ kind: 'RATE', retryAfterSeconds: 30, retryAtMs: 0 }).lines,
      resendNoticeText({ attempt: 1, delayMs: 1500 }),
    ].join(' ');
    expect(all).not.toMatch(/\breal\b/i);
  });
});
