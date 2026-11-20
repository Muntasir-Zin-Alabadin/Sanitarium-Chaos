// Overall request window (task 3.7; Req 38.3, 38.8, 38.22). Manual clock, no timers.
import { isHealthPath, REQUEST_WINDOW_SECONDS, RequestWindow } from './request-window';

function windowWithClock(limit: number) {
  let now = 1_000;
  const window = new RequestWindow(limit, () => now);
  return {
    window,
    advance(ms: number) {
      now += ms;
    },
  };
}

describe('RequestWindow', () => {
  it('admits up to the limit within 60 s, then rejects with Retry-After to the oldest slot', () => {
    const { window, advance } = windowWithClock(3);
    expect(window.tryAdmit()).toEqual({ admitted: true });
    advance(10_000);
    expect(window.tryAdmit()).toEqual({ admitted: true });
    expect(window.tryAdmit()).toEqual({ admitted: true });
    advance(5_000);
    // Oldest admission was 15 s ago: it leaves the window in 45 s.
    expect(window.tryAdmit()).toEqual({ admitted: false, retryAfterSeconds: 45 });
  });

  it('frees a slot exactly when the oldest admission is 60 s old, and rejections do not count', () => {
    const { window, advance } = windowWithClock(1);
    expect(window.tryAdmit().admitted).toBe(true);
    for (let i = 0; i < 5; i += 1) {
      advance(10_000);
      expect(window.tryAdmit().admitted).toBe(false);
    }
    advance(9_999);
    expect(window.tryAdmit()).toEqual({ admitted: false, retryAfterSeconds: 1 });
    advance(1);
    expect(window.tryAdmit()).toEqual({ admitted: true });
  });

  it('reports Retry-After of at least 1 s and rounds up', () => {
    const { window, advance } = windowWithClock(1);
    window.tryAdmit();
    advance(59_999.5);
    expect(window.tryAdmit()).toEqual({ admitted: false, retryAfterSeconds: 1 });
  });

  it('a new instance starts empty (simulated restart)', () => {
    const first = windowWithClock(1);
    first.window.tryAdmit();
    expect(first.window.tryAdmit().admitted).toBe(false);
    expect(windowWithClock(1).window.tryAdmit().admitted).toBe(true);
  });

  it('describes itself as a global memory limit', () => {
    expect(new RequestWindow(120).limitInfo()).toEqual({
      scope: 'global',
      name: 'overall_request_rate',
      store: 'memory',
      limit: 120,
      windowSeconds: REQUEST_WINDOW_SECONDS,
    });
  });
});

describe('isHealthPath', () => {
  it.each(['/health', '/health/live', '/health/ready'])('exempts %p', (path) => {
    expect(isHealthPath(path)).toBe(true);
  });

  it.each(['/', '/sessions', '/healthz', '/patients/health', '/health-check'])(
    'counts %p',
    (path) => {
      expect(isHealthPath(path)).toBe(false);
    },
  );
});
