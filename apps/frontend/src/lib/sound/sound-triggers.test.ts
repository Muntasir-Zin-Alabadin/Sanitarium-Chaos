import { ekgPointForStatus, type EkgState, type PatientView } from '@sanitarium/contracts';
import { buildBeatStrip, beatTimes } from '@/lib/ekg/beat-strip';
import { createAppStore } from '@/state/store';
import {
  createSoundActivation,
  isActivationInput,
  type ActivationContext,
  type ActivationInput,
  type ActivationTarget,
} from './activation';
import { LOOKAHEAD_MS, SCHEDULER_TICK_MS, createBeepScheduler } from './beep-scheduler';
import type { SoundEvent } from './engine';
import { alarmAnnouncement, createToneTrigger, subscribeAlarm } from './triggers';

// SoundProvider logic (task 5.35, design 4.3.7): activation gating, beep scheduling
// against a fake clock, and one alarm plus one announcement per response.

class FakeTarget implements ActivationTarget {
  readonly listeners = new Map<string, (event: ActivationInput) => void>();
  addEventListener(type: string, listener: (event: ActivationInput) => void) {
    this.listeners.set(type, listener);
  }
  removeEventListener(type: string) {
    this.listeners.delete(type);
  }
  fire(event: ActivationInput) {
    this.listeners.get(event.type)?.(event);
  }
}

class FakeContext implements ActivationContext {
  state = 'suspended';
  resumeResult: 'running' | 'suspended' = 'running';
  resumes = 0;
  private listener: (() => void) | null = null;
  resume() {
    this.resumes += 1;
    this.state = this.resumeResult;
    return Promise.resolve();
  }
  addEventListener(_type: 'statechange', listener: () => void) {
    this.listener = listener;
  }
  removeEventListener() {
    this.listener = null;
  }
  setState(state: string) {
    this.state = state;
    this.listener?.();
  }
}

function setup() {
  const target = new FakeTarget();
  const contexts: FakeContext[] = [];
  const log: string[] = [];
  const activation = createSoundActivation({
    target,
    createContext: () => {
      const c = new FakeContext();
      contexts.push(c);
      return c;
    },
    onRunning: () => log.push('running'),
    onStopped: () => log.push('stopped'),
  });
  return { target, contexts, log, activation };
}

describe('activation gating', () => {
  it('ignores modifier-only keys and accepts pointerdown, other keys and touchend', () => {
    expect(isActivationInput({ type: 'keydown', key: 'Shift' })).toBe(false);
    expect(isActivationInput({ type: 'keydown', key: 'Meta' })).toBe(false);
    expect(isActivationInput({ type: 'keydown', key: 'Enter' })).toBe(true);
    expect(isActivationInput({ type: 'pointerdown' })).toBe(true);
    expect(isActivationInput({ type: 'touchend' })).toBe(true);
    expect(isActivationInput({ type: 'wheel' })).toBe(false);
  });

  it('creates one context on the first qualifying input and activates when running', () => {
    const { target, contexts, log, activation } = setup();
    target.fire({ type: 'keydown', key: 'Control' });
    expect(contexts).toHaveLength(0);
    target.fire({ type: 'pointerdown' });
    expect(contexts).toHaveLength(1);
    expect(activation.activated).toBe(true);
    expect(log).toEqual(['running']);
    expect(target.listeners.size).toBe(0);
  });

  it('keeps listening after a resume that leaves the context suspended', async () => {
    const { target, contexts, activation } = setup();
    target.fire({ type: 'pointerdown' });
    // First context: make it fail to run, then retry with the same context.
    const ctx = contexts[0]!;
    ctx.setState('suspended');
    expect(activation.activated).toBe(false);
    ctx.resumeResult = 'suspended';
    target.fire({ type: 'keydown', key: 'Escape' });
    await Promise.resolve();
    expect(activation.activated).toBe(false);
    expect(target.listeners.size).toBe(3);
    ctx.resumeResult = 'running';
    target.fire({ type: 'touchend' });
    expect(contexts).toHaveLength(1);
    expect(activation.activated).toBe(true);
  });

  it('re-attaches the listeners when the context is interrupted', () => {
    const { target, contexts, log } = setup();
    target.fire({ type: 'pointerdown' });
    contexts[0]!.setState('interrupted');
    expect(log).toEqual(['running', 'stopped']);
    expect(target.listeners.size).toBe(3);
  });
});

describe('beep scheduler', () => {
  const reading = {
    state: 'STABLE' as const,
    waveform: [200, 400, 200].map((status) => ekgPointForStatus(status)),
  };

  function schedulerAt() {
    const clock = { now: 0, audio: 5, hidden: false };
    const played: SoundEvent[] = [];
    const scheduler = createBeepScheduler({
      now: () => clock.now,
      audioTime: () => clock.audio + clock.now / 1000,
      isHidden: () => clock.hidden,
      play: (e) => {
        played.push(e);
        return true;
      },
      setInterval: () => 1,
      clearInterval: () => undefined,
    });
    return { clock, played, scheduler };
  }

  it('schedules each beat once, inside the 200 ms look-ahead, on the audio clock', () => {
    const { clock, played, scheduler } = schedulerAt();
    const strip = buildBeatStrip(reading);
    scheduler.setTrace(strip, 0);
    const expected = beatTimes(strip, 0).concat(beatTimes(strip, strip.loopMs));
    for (clock.now = 0; clock.now <= 2 * strip.loopMs - LOOKAHEAD_MS;) {
      scheduler.tick();
      clock.now += SCHEDULER_TICK_MS;
    }
    const times = played.map((e) => (e.kind === 'beat' ? Math.round((e.at - 5) * 1000) : -1));
    expect(times).toEqual(expected.map(Math.round));
    expect(played.map((e) => (e.kind === 'beat' ? e.template : ''))).toEqual([
      'NORMAL',
      'WEAK',
      'NORMAL',
      'NORMAL',
      'WEAK',
      'NORMAL',
    ]);
  });

  it('skips while hidden and schedules nothing for FLATLINE or IDLE', () => {
    const { clock, played, scheduler } = schedulerAt();
    clock.hidden = true;
    scheduler.setTrace(buildBeatStrip(reading), 0);
    for (clock.now = 0; clock.now < 3000; clock.now += SCHEDULER_TICK_MS) scheduler.tick();
    clock.hidden = false;
    for (const state of ['FLATLINE', 'IDLE'] as const) {
      scheduler.setTrace(buildBeatStrip({ ...reading, state }), 0);
      for (clock.now = 0; clock.now < 3000; clock.now += SCHEDULER_TICK_MS) scheduler.tick();
    }
    expect(played).toEqual([]);
  });
});

describe('flatline tone and alarm triggers', () => {
  it('fires the tone on a change to FLATLINE and on opening a FLATLINE Room, once', () => {
    const opened = createToneTrigger();
    expect(opened('FLATLINE')).toBe(true);
    expect(opened('FLATLINE')).toBe(false);
    const changed = createToneTrigger();
    const states: EkgState[] = ['IDLE', 'ADVERSE', 'FLATLINE', 'FLATLINE', 'RECOVERED', 'FLATLINE'];
    expect(states.map((s) => changed(s))).toEqual([false, false, true, false, false, true]);
  });

  it('plays one alarm and pushes one announcement per response with a new flatline', () => {
    const store = createAppStore();
    store
      .getState()
      .setPatients([{ id: 'p1', label: 'Ledger / Transfer' } as unknown as PatientView]);
    const played: SoundEvent[] = [];
    const announced: string[] = [];
    store.subscribe((s, prev) => {
      if (s.announcementSeq !== prev.announcementSeq && s.announcement !== null) {
        announced.push(s.announcement);
      }
    });
    const stop = subscribeAlarm(store, (e) => {
      played.push(e);
      return false; // sound off or not activated: the announcement is still made
    });
    const flat = (id: string) => ({ id, flatline: true });
    store.getState().observeFlatlines('p1', [flat('a'), flat('b')]);
    store.getState().observeFlatlines('p1', [flat('a')]);
    store.getState().observeFlatlines('p1', [flat('c')]);
    stop();
    expect(played).toEqual([{ kind: 'alarm' }, { kind: 'alarm' }]);
    expect(announced).toEqual([
      alarmAnnouncement('Ledger / Transfer'),
      alarmAnnouncement('Ledger'),
    ]);
    expect(announced[0]).toBe('Alarm: flatline recorded for Ledger patient');
  });
});
