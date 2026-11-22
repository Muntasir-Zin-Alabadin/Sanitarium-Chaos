import type { AudioBackend, GainPort, OscillatorPort, OscillatorWave } from './audio-backend';

// Monitor sound engine (design 4.3.7, Req 27.28a to 27.29, 27.31, 28.13, 28.14). Every
// sound is one oscillator through its own envelope gain into one master gain. `play`
// discards (never queues) while sound is off or not yet activated, so nothing heard later
// replays an earlier event. Voices never overlap. The reduced-motion setting is not an input.

/** Master gain is only ever 0 or this value (Req 28.14). No volume control exists. */
export const MAX_OUTPUT_GAIN = 0.2;
/** Upper bound of every voice envelope, so one voice peaks at 0.1 of full scale. */
export const MAX_VOICE_GAIN = 0.5;
/** Mute: master ramps to 0 in 30 ms and every source stops at t + 40 ms (Req 28.13). */
export const MUTE_RAMP_S = 0.03;
export const MUTE_STOP_S = 0.04;
export const UNMUTE_RAMP_S = 0.03;
/** When one response triggers both, the flatline tone starts this long after the alarm. */
export const TONE_AFTER_ALARM_S = 0.25;
/** A tone started this recently belongs to the same response as an arriving alarm. */
const SAME_RESPONSE_S = 0.05;

export type SoundKind = 'BEAT_NORMAL' | 'BEAT_WEAK' | 'FLATLINE_TONE' | 'ALARM';

interface Pulse {
  /** Offset from the voice start, seconds. */
  readonly at: number;
  readonly attack: number;
  readonly hold: number;
  readonly release: number;
}

export interface SoundSpec {
  readonly wave: OscillatorWave;
  readonly frequencyHz: number;
  readonly voiceGain: number;
  readonly pulses: readonly Pulse[];
  /** Length of the voice slot, seconds (the alarm includes its trailing gap). */
  readonly durationS: number;
}

const BEEP_PULSE: Pulse = { at: 0, attack: 0.005, hold: 0.06, release: 0.015 };

export const SOUND_SPECS: Readonly<Record<SoundKind, SoundSpec>> = {
  BEAT_NORMAL: {
    wave: 'sine',
    frequencyHz: 1000,
    voiceGain: 0.5,
    pulses: [BEEP_PULSE],
    durationS: 0.08,
  },
  BEAT_WEAK: {
    wave: 'sine',
    frequencyHz: 800,
    voiceGain: 0.35,
    pulses: [BEEP_PULSE],
    durationS: 0.08,
  },
  FLATLINE_TONE: {
    wave: 'sine',
    frequencyHz: 1000,
    voiceGain: 0.4,
    pulses: [{ at: 0, attack: 0.02, hold: 3.68, release: 0.3 }],
    durationS: 4.0,
  },
  ALARM: {
    wave: 'triangle',
    frequencyHz: 880,
    voiceGain: 0.5,
    // Three 150 ms pulses with 100 ms gaps, 10 ms ramps each.
    pulses: [0, 0.25, 0.5].map((at) => ({ at, attack: 0.01, hold: 0.13, release: 0.01 })),
    durationS: 0.75,
  },
};

export type SoundEvent =
  /** A beat beep at an audio-clock time from the rhythm clock (`beatTimes`). */
  | { readonly kind: 'beat'; readonly template: 'NORMAL' | 'WEAK'; readonly at: number }
  | { readonly kind: 'flatline-tone' }
  | { readonly kind: 'alarm' };

interface Voice {
  readonly kind: SoundKind;
  readonly start: number;
  end: number;
  readonly osc: OscillatorPort;
  readonly gain: GainPort;
}

export interface SoundEngine {
  readonly enabled: boolean;
  readonly activated: boolean;
  /** Sound_Toggle. Off ramps the master to 0 and stops every source (mute). */
  setEnabled(on: boolean): void;
  /** Called by the SoundProvider once its AudioContext is running. */
  activate(backend: AudioBackend): void;
  /** The context left `running` (for example an OS audio interruption). */
  deactivate(): void;
  /** Schedules the sound, or discards it and returns false. Never queues. */
  play(event: SoundEvent): boolean;
  /** Audio clock in seconds while activated, else null (for the beep scheduler). */
  currentTime(): number | null;
}

export function createSoundEngine(options: { enabled?: boolean } = {}): SoundEngine {
  let enabled = options.enabled ?? true;
  let activated = false;
  let backend: AudioBackend | null = null;
  let master: GainPort | null = null;
  const voices = new Set<Voice>();

  const prune = (now: number) => {
    for (const v of voices) if (v.end <= now) voices.delete(v);
  };

  /** Ends a voice at `time` (or before it starts, so it never sounds). */
  const cut = (v: Voice, time: number) => {
    const at = Math.max(time, v.start);
    v.osc.stop(at);
    v.end = at;
    voices.delete(v);
  };

  const schedule = (b: AudioBackend, out: GainPort, kind: SoundKind, start: number): Voice => {
    const spec = SOUND_SPECS[kind];
    const peak = Math.min(spec.voiceGain, MAX_VOICE_GAIN);
    const gain = b.createGain(0);
    const osc = b.createOscillator(spec.wave, spec.frequencyHz);
    osc.connect(gain);
    gain.connect(out);
    gain.gain.setValueAtTime(0, start);
    for (const p of spec.pulses) {
      const t0 = start + p.at;
      gain.gain.setValueAtTime(0, t0);
      gain.gain.linearRampToValueAtTime(peak, t0 + p.attack);
      gain.gain.setValueAtTime(peak, t0 + p.attack + p.hold);
      gain.gain.linearRampToValueAtTime(0, t0 + p.attack + p.hold + p.release);
    }
    const end = start + spec.durationS;
    const voice: Voice = { kind, start, end, osc, gain };
    osc.onEnded(() => {
      osc.disconnect();
      gain.disconnect();
      voices.delete(voice);
    });
    osc.start(start);
    osc.stop(end);
    voices.add(voice);
    return voice;
  };

  const overlaps = (start: number, end: number) =>
    [...voices].some((v) => v.start < end && start < v.end);

  const find = (kind: SoundKind) => [...voices].find((v) => v.kind === kind);

  /** Stops beeps that would sound inside [start, end), so voices never overlap. */
  const clearBeeps = (start: number, end: number, now: number) => {
    for (const v of [...voices]) {
      if (v.kind !== 'BEAT_NORMAL' && v.kind !== 'BEAT_WEAK') continue;
      if (v.start < end && start < v.end) cut(v, Math.max(now, start));
    }
  };

  const stopAll = (time: number) => {
    // A stop time before a source's start means it never sounds (Web Audio rule).
    for (const v of voices) v.osc.stop(time);
    voices.clear();
  };

  const rampMaster = (target: number, rampS: number) => {
    if (backend === null || master === null) return;
    const t = backend.currentTime();
    const g = master.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(target, t + rampS);
  };

  return {
    get enabled() {
      return enabled;
    },
    get activated() {
      return activated;
    },

    setEnabled(on) {
      if (on === enabled) return;
      enabled = on;
      if (on) {
        rampMaster(MAX_OUTPUT_GAIN, UNMUTE_RAMP_S);
        return;
      }
      rampMaster(0, MUTE_RAMP_S);
      if (backend !== null) stopAll(backend.currentTime() + MUTE_STOP_S);
    },

    activate(next) {
      if (backend !== next) {
        if (backend !== null) stopAll(backend.currentTime());
        backend = next;
        master = next.createGain(enabled ? MAX_OUTPUT_GAIN : 0);
        master.connect(next.destination);
      }
      activated = true;
    },

    deactivate() {
      activated = false;
      if (backend !== null) stopAll(backend.currentTime());
    },

    currentTime() {
      return activated && backend !== null ? backend.currentTime() : null;
    },

    play(event) {
      const b = backend;
      const out = master;
      if (!enabled || !activated || b === null || out === null || !b.isRunning()) return false;
      const now = b.currentTime();
      prune(now);

      if (event.kind === 'beat') {
        const kind = event.template === 'NORMAL' ? 'BEAT_NORMAL' : 'BEAT_WEAK';
        const start = event.at;
        if (start < now || overlaps(start, start + SOUND_SPECS[kind].durationS)) return false;
        schedule(b, out, kind, start);
        return true;
      }

      if (event.kind === 'alarm') {
        if (find('ALARM') !== undefined) return false;
        const tone = find('FLATLINE_TONE');
        const replayTone = tone !== undefined && tone.start >= now - SAME_RESPONSE_S;
        if (tone !== undefined) cut(tone, now);
        clearBeeps(now, now + SOUND_SPECS.ALARM.durationS, now);
        const alarm = schedule(b, out, 'ALARM', now);
        if (replayTone) {
          const toneStart = alarm.end + TONE_AFTER_ALARM_S;
          clearBeeps(toneStart, toneStart + SOUND_SPECS.FLATLINE_TONE.durationS, now);
          schedule(b, out, 'FLATLINE_TONE', toneStart);
        }
        return true;
      }

      // Flatline tone: once per change or opening; after a running alarm, 250 ms later.
      if (find('FLATLINE_TONE') !== undefined) return false;
      const alarm = find('ALARM');
      const start = alarm === undefined ? now : alarm.end + TONE_AFTER_ALARM_S;
      clearBeeps(start, start + SOUND_SPECS.FLATLINE_TONE.durationS, now);
      schedule(b, out, 'FLATLINE_TONE', start);
      return true;
    },
  };
}
