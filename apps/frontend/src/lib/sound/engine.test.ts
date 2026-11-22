import { FakeAudioBackend, type FakeOscillator } from './__fixtures__/fake-audio-backend';
import {
  MAX_OUTPUT_GAIN,
  MAX_VOICE_GAIN,
  SOUND_SPECS,
  TONE_AFTER_ALARM_S,
  createSoundEngine,
} from './engine';

// Sound engine tests against the recording fake backend (task 5.34, design 4.3.7).

const close = (a: number, b: number) => Math.abs(a - b) < 1e-9;

/** The interval a source actually sounds, or null when it never sounds. */
function sounding(osc: FakeOscillator): [number, number] | null {
  if (osc.startAt === null) return null;
  const stop = osc.stopAt ?? Infinity;
  return stop > osc.startAt ? [osc.startAt, stop] : null;
}

function activeEngine(enabled = true) {
  const backend = new FakeAudioBackend();
  const engine = createSoundEngine({ enabled });
  engine.activate(backend);
  return { backend, engine };
}

describe('activation gating: discard, never queue', () => {
  it('plays nothing before activation and replays nothing after it', () => {
    const engine = createSoundEngine();
    expect(engine.play({ kind: 'alarm' })).toBe(false);
    expect(engine.play({ kind: 'flatline-tone' })).toBe(false);
    expect(engine.play({ kind: 'beat', template: 'NORMAL', at: 0.1 })).toBe(false);
    const backend = new FakeAudioBackend();
    engine.activate(backend);
    expect(engine.activated).toBe(true);
    expect(backend.oscillators).toHaveLength(0);
    backend.now = 1;
    expect(backend.oscillators).toHaveLength(0);
  });

  it('discards while sound is off and replays nothing when it is turned on', () => {
    const { backend, engine } = activeEngine(false);
    expect(engine.play({ kind: 'alarm' })).toBe(false);
    engine.setEnabled(true);
    expect(backend.oscillators).toHaveLength(0);
  });

  it('discards while the context is not running and after deactivation', () => {
    const { backend, engine } = activeEngine();
    backend.running = false;
    expect(engine.play({ kind: 'alarm' })).toBe(false);
    backend.running = true;
    engine.deactivate();
    expect(engine.play({ kind: 'alarm' })).toBe(false);
    expect(backend.oscillators).toHaveLength(0);
  });
});

describe('sound parameters', () => {
  it('beeps at 1000 Hz (normal) and 800 Hz (weak), 80 ms each', () => {
    const { backend, engine } = activeEngine();
    expect(engine.play({ kind: 'beat', template: 'NORMAL', at: 0.1 })).toBe(true);
    expect(engine.play({ kind: 'beat', template: 'WEAK', at: 1.1 })).toBe(true);
    const [normal, weak] = backend.oscillators;
    expect([normal?.wave, normal?.frequencyHz]).toEqual(['sine', 1000]);
    expect([weak?.wave, weak?.frequencyHz]).toEqual(['sine', 800]);
    expect(close((normal?.stopAt ?? 0) - 0.1, 0.08)).toBe(true);
  });

  it('flatline tone lasts 4.0 s; the alarm is three 150 ms triangle pulses', () => {
    const { backend, engine } = activeEngine();
    engine.play({ kind: 'flatline-tone' });
    const tone = backend.oscillators[0];
    expect(tone?.stopAt).toBe(4);
    backend.now = 10;
    engine.play({ kind: 'alarm' });
    const alarm = backend.oscillators[1];
    expect([alarm?.wave, alarm?.frequencyHz]).toEqual(['triangle', 880]);
    expect(SOUND_SPECS.ALARM.pulses).toHaveLength(3);
    for (const p of SOUND_SPECS.ALARM.pulses) {
      expect(close(p.attack + p.hold + p.release, 0.15)).toBe(true);
    }
  });
});

describe('gain limits (Req 28.14)', () => {
  it('sets the master gain only to 0 or 0.2 and every voice at most 0.5', () => {
    const { backend, engine } = activeEngine();
    engine.play({ kind: 'alarm' });
    engine.play({ kind: 'flatline-tone' });
    backend.now = 0.2;
    engine.setEnabled(false);
    backend.now = 0.5;
    engine.setEnabled(true);
    engine.play({ kind: 'beat', template: 'NORMAL', at: 0.6 });
    const master = backend.master;
    expect(master).toBeDefined();
    for (const v of master?.gain.targets(master.initial) ?? []) {
      expect([0, MAX_OUTPUT_GAIN]).toContain(v);
    }
    const voices = backend.gains.filter((g) => g !== master);
    expect(voices.length).toBeGreaterThan(0);
    for (const g of voices) {
      for (const v of g.gain.targets(g.initial)) expect(v).toBeLessThanOrEqual(MAX_VOICE_GAIN);
    }
  });
});

describe('mute within 100 ms (Req 28.13)', () => {
  it('ramps the master to 0 and stops every source by t + 0.1 s', () => {
    const { backend, engine } = activeEngine();
    engine.play({ kind: 'flatline-tone' });
    engine.play({ kind: 'alarm' });
    backend.now = 0.3;
    engine.play({ kind: 'beat', template: 'NORMAL', at: 0.35 });
    const t = 0.31;
    backend.now = t;
    engine.setEnabled(false);
    const last = backend.master?.gain.events.at(-1);
    expect(last).toEqual({ type: 'ramp', value: 0, time: t + 0.03 });
    for (const osc of backend.oscillators) {
      const span = sounding(osc);
      if (span !== null) expect(span[1]).toBeLessThanOrEqual(t + 0.1);
    }
    expect(engine.play({ kind: 'alarm' })).toBe(false);
  });
});

describe('voice order and overlap', () => {
  it('plays the alarm first and the tone 250 ms after it when one response triggers both', () => {
    const { backend, engine } = activeEngine();
    engine.play({ kind: 'flatline-tone' });
    engine.play({ kind: 'alarm' });
    const alarm = backend.oscillators.find((o) => o.wave === 'triangle');
    const tones = backend.oscillators.filter((o) => o.wave === 'sine');
    expect(alarm?.startAt).toBe(0);
    const heardTones = tones.map(sounding).filter((s) => s !== null);
    expect(heardTones).toHaveLength(1);
    expect(close(heardTones[0]?.[0] ?? -1, SOUND_SPECS.ALARM.durationS + TONE_AFTER_ALARM_S)).toBe(
      true,
    );
  });

  it('delays a tone requested during the alarm and suppresses beeps while either plays', () => {
    const { backend, engine } = activeEngine();
    engine.play({ kind: 'alarm' });
    engine.play({ kind: 'flatline-tone' });
    const tone = backend.oscillators[1];
    expect(close(tone?.startAt ?? -1, 1.0)).toBe(true);
    expect(engine.play({ kind: 'beat', template: 'NORMAL', at: 0.3 })).toBe(false);
    expect(engine.play({ kind: 'beat', template: 'WEAK', at: 2 })).toBe(false);
    expect(engine.play({ kind: 'flatline-tone' })).toBe(false);
    expect(engine.play({ kind: 'beat', template: 'NORMAL', at: 5.1 })).toBe(true);
    const spans = backend.oscillators
      .map(sounding)
      .filter((s): s is [number, number] => s !== null)
      .sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < spans.length; i += 1) {
      expect(spans[i]?.[0]).toBeGreaterThanOrEqual(spans[i - 1]?.[1] ?? Infinity);
    }
  });

  it('cuts a scheduled beep that the alarm would overlap', () => {
    const { backend, engine } = activeEngine();
    engine.play({ kind: 'beat', template: 'NORMAL', at: 0.1 });
    engine.play({ kind: 'alarm' });
    const beep = backend.oscillators[0];
    expect(beep === undefined ? 'missing' : sounding(beep)).toBeNull();
  });
});
