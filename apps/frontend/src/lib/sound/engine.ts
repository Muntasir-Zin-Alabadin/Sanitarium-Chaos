import type {
  AudioBackend,
  AudioNodePort,
  GainPort,
  OscillatorWave,
  SourcePort,
} from './audio-backend';

// Monitor sound engine (design 4.3.7, Req 27.28a to 27.29, 27.31, 28.13, 28.14). Every
// monitor sound is one oscillator through its own envelope gain into one master gain; the
// decorative Watcher scare is a detuned drone plus filtered noise into the same master.
// `play` discards (never queues) while sound is off or not yet activated, so nothing heard
// later replays an earlier event. Voices never overlap. The reduced-motion setting is not
// an input.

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
/** Every voice kind: the monitor sounds plus the decorative Watcher scare. */
export type VoiceKind = SoundKind | 'WATCHER_SCARE';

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

interface Envelope {
  readonly at: number;
  readonly attack: number;
  readonly hold: number;
  readonly release: number;
  readonly peak: number;
}

/**
 * Watcher lights-out cue (decorative, user-triggered): two detuned sawtooth oscillators
 * through a lowpass filter, falling slowly in pitch, plus bandpass-filtered noise that
 * swells and fades like a breath. The envelope peaks add up to at most MAX_VOICE_GAIN.
 */
export const WATCHER_SCARE_SPEC = {
  durationS: 2.5,
  drone: {
    wave: 'sawtooth' as OscillatorWave,
    fromHz: [62, 63.2] as const,
    toHz: [41, 41.7] as const,
    filterHz: 480,
    filterQ: 0.7,
    envelope: { at: 0, attack: 0.35, hold: 1.4, release: 0.7, peak: 0.18 } as Envelope,
  },
  breath: {
    filterHz: 750,
    filterQ: 0.9,
    envelope: { at: 0.4, attack: 0.8, hold: 0.2, release: 0.9, peak: 0.14 } as Envelope,
  },
} as const;

export type SoundEvent =
  /** A beat beep at an audio-clock time from the rhythm clock (`beatTimes`). */
  | { readonly kind: 'beat'; readonly template: 'NORMAL' | 'WEAK'; readonly at: number }
  | { readonly kind: 'flatline-tone' }
  | { readonly kind: 'alarm' }
  /** Watcher lights-out cue; recorded sounds (alarm, flatline tone) take priority. */
  | { readonly kind: 'watcher-scare' };

interface Voice {
  readonly kind: VoiceKind;
  readonly start: number;
  end: number;
  readonly sources: readonly SourcePort[];
  readonly nodes: readonly AudioNodePort[];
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
    for (const s of v.sources) s.stop(at);
    v.end = at;
    voices.delete(v);
  };

  /** Starts the sources at `start`, stops them at `end`, and tracks the voice. */
  const track = (
    kind: VoiceKind,
    start: number,
    end: number,
    sources: readonly SourcePort[],
    nodes: readonly AudioNodePort[],
  ): Voice => {
    const voice: Voice = { kind, start, end, sources, nodes };
    let ended = 0;
    for (const s of sources) {
      s.onEnded(() => {
        ended += 1;
        if (ended < sources.length) return;
        for (const n of nodes) n.disconnect();
        voices.delete(voice);
      });
      s.start(start);
      s.stop(end);
    }
    voices.add(voice);
    return voice;
  };

  const envelope = (gain: GainPort, start: number, e: Envelope) => {
    const peak = Math.min(e.peak, MAX_VOICE_GAIN);
    const t0 = start + e.at;
    gain.gain.setValueAtTime(0, start);
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(peak, t0 + e.attack);
    gain.gain.setValueAtTime(peak, t0 + e.attack + e.hold);
    gain.gain.linearRampToValueAtTime(0, t0 + e.attack + e.hold + e.release);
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
    return track(kind, start, start + spec.durationS, [osc], [osc, gain]);
  };

  const scheduleScare = (b: AudioBackend, out: GainPort, start: number): Voice => {
    const spec = WATCHER_SCARE_SPEC;
    const end = start + spec.durationS;
    const droneFilter = b.createFilter('lowpass', spec.drone.filterHz, spec.drone.filterQ);
    droneFilter.connect(out);
    const sources: SourcePort[] = [];
    const nodes: AudioNodePort[] = [droneFilter];
    spec.drone.fromHz.forEach((fromHz, i) => {
      const osc = b.createOscillator(spec.drone.wave, fromHz);
      const gain = b.createGain(0);
      osc.frequency.setValueAtTime(fromHz, start);
      osc.frequency.linearRampToValueAtTime(spec.drone.toHz[i] ?? fromHz, end);
      envelope(gain, start, spec.drone.envelope);
      osc.connect(gain);
      gain.connect(droneFilter);
      sources.push(osc);
      nodes.push(osc, gain);
    });
    const noise = b.createNoise(spec.durationS);
    const breathFilter = b.createFilter('bandpass', spec.breath.filterHz, spec.breath.filterQ);
    const breathGain = b.createGain(0);
    envelope(breathGain, start, spec.breath.envelope);
    noise.connect(breathFilter);
    breathFilter.connect(breathGain);
    breathGain.connect(out);
    sources.push(noise);
    nodes.push(noise, breathFilter, breathGain);
    return track('WATCHER_SCARE', start, end, sources, nodes);
  };

  const overlaps = (start: number, end: number) =>
    [...voices].some((v) => v.start < end && start < v.end);

  const find = (kind: VoiceKind) => [...voices].find((v) => v.kind === kind);

  /** The decorative scare yields at once to a recorded sound (alarm, flatline tone). */
  const cutScare = (now: number) => {
    const scare = find('WATCHER_SCARE');
    if (scare !== undefined) cut(scare, now);
  };

  /** Stops beeps that would sound inside [start, end), so voices never overlap. */
  const clearBeeps = (start: number, end: number, now: number) => {
    for (const v of [...voices]) {
      if (v.kind !== 'BEAT_NORMAL' && v.kind !== 'BEAT_WEAK') continue;
      if (v.start < end && start < v.end) cut(v, Math.max(now, start));
    }
  };

  const stopAll = (time: number) => {
    // A stop time before a source's start means it never sounds (Web Audio rule).
    for (const v of voices) for (const s of v.sources) s.stop(time);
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

      if (event.kind === 'watcher-scare') {
        const busy = [...voices].some(
          (v) => v.kind === 'ALARM' || v.kind === 'FLATLINE_TONE' || v.kind === 'WATCHER_SCARE',
        );
        if (busy) return false;
        // Beeps pause while it plays: scheduled ones are cut, later ones overlap and are dropped.
        clearBeeps(now, now + WATCHER_SCARE_SPEC.durationS, now);
        scheduleScare(b, out, now);
        return true;
      }

      if (event.kind === 'alarm') {
        if (find('ALARM') !== undefined) return false;
        cutScare(now);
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
      cutScare(now);
      const alarm = find('ALARM');
      const start = alarm === undefined ? now : alarm.end + TONE_AFTER_ALARM_S;
      clearBeeps(start, start + SOUND_SPECS.FLATLINE_TONE.durationS, now);
      schedule(b, out, 'FLATLINE_TONE', start);
      return true;
    },
  };
}
