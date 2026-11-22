import { EKG_STATES } from '@sanitarium/contracts';
import { WATCHER_FULL_REACH_PX, WATCHER_SHAPE, pupilOffset, watcherMood } from './watcher-mood';

describe('watcherMood', () => {
  it('narrows on FLATLINE, relaxes on RECOVERED, stays open otherwise', () => {
    expect(watcherMood('FLATLINE', false)).toBe('NARROW');
    expect(watcherMood('RECOVERED', false)).toBe('RELAXED');
    for (const state of ['IDLE', 'STABLE', 'ADVERSE'] as const) {
      expect(watcherMood(state, false)).toBe('OPEN');
    }
    expect(watcherMood(null, false)).toBe('OPEN');
  });

  it('closes while the Autopsy panel is open, whatever the EKG_State', () => {
    for (const state of [...EKG_STATES, null]) expect(watcherMood(state, true)).toBe('CLOSED');
  });

  it('orders the apertures: open > relaxed > narrow > closed', () => {
    const a = (m: keyof typeof WATCHER_SHAPE) => WATCHER_SHAPE[m].aperture;
    expect(a('OPEN')).toBeGreaterThan(a('RELAXED'));
    expect(a('RELAXED')).toBeGreaterThan(a('NARROW'));
    expect(a('NARROW')).toBeGreaterThan(a('CLOSED'));
    expect(a('CLOSED')).toBe(0);
  });
});

describe('pupilOffset', () => {
  it('points toward the pointer and is clamped to the reach', () => {
    expect(pupilOffset(WATCHER_FULL_REACH_PX * 10, 0, 9)).toEqual({ x: 9, y: 0 });
    const half = pupilOffset(0, WATCHER_FULL_REACH_PX / 2, 8);
    expect(half.x).toBeCloseTo(0);
    expect(half.y).toBeCloseTo(4);
    const far = pupilOffset(-3000, -4000, 5);
    expect(Math.hypot(far.x, far.y)).toBeCloseTo(5);
    expect(far.x).toBeLessThan(0);
    expect(far.y).toBeLessThan(0);
  });

  it('stays centered at the center, with no reach, or for non-finite input', () => {
    expect(pupilOffset(0, 0, 9)).toEqual({ x: 0, y: 0 });
    expect(pupilOffset(50, 50, 0)).toEqual({ x: 0, y: 0 });
    expect(pupilOffset(Number.NaN, 1, 9)).toEqual({ x: 0, y: 0 });
    expect(pupilOffset(Number.POSITIVE_INFINITY, 1, 9)).toEqual({ x: 0, y: 0 });
  });
});
