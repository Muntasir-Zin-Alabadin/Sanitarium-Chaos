import { createAnnouncer } from './announcer';

describe('announcer', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('writes messages one at a time in push order, each held for holdMs', () => {
    const written: string[] = [];
    const announcer = createAnnouncer((m) => written.push(m), { holdMs: 500 });
    announcer.push('Examination running');
    announcer.push('Examination completed');
    announcer.push('Flatline recorded');
    expect(written).toEqual(['Examination running']);
    jest.advanceTimersByTime(499);
    expect(written).toEqual(['Examination running']);
    jest.advanceTimersByTime(1);
    expect(written).toEqual(['Examination running', 'Examination completed']);
    jest.advanceTimersByTime(500);
    expect(written).toEqual(['Examination running', 'Examination completed', 'Flatline recorded']);
  });

  it('writes at once when idle, repeats a repeated message, ignores empty text', () => {
    const written: string[] = [];
    const announcer = createAnnouncer((m) => written.push(m), { holdMs: 500 });
    announcer.push('A');
    jest.advanceTimersByTime(600);
    announcer.push('  ');
    announcer.push('A');
    expect(written).toEqual(['A', 'A']);
  });

  it('dispose drops queued messages', () => {
    const written: string[] = [];
    const announcer = createAnnouncer((m) => written.push(m), { holdMs: 500 });
    announcer.push('first');
    announcer.push('second');
    announcer.dispose();
    jest.advanceTimersByTime(1000);
    announcer.push('third');
    expect(written).toEqual(['first']);
  });
});
