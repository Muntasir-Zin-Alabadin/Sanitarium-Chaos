// Audio backend port of the monitor sound engine (design 4.3.7, Req 27.29). The engine
// talks only to this port, so tests inject a recording fake. The Web Audio adapter uses
// oscillators, gain and filter nodes, and a noise buffer filled in code: no audio files,
// no `<audio>` element, no AudioWorklet.

export type OscillatorWave = 'sine' | 'triangle' | 'sawtooth';
export type FilterKind = 'lowpass' | 'bandpass';

/** The automation subset of `AudioParam` the engine uses. */
export interface AudioParamPort {
  readonly value: number;
  setValueAtTime(value: number, time: number): void;
  linearRampToValueAtTime(value: number, time: number): void;
  cancelScheduledValues(time: number): void;
}

export interface AudioNodePort {
  connect(destination: AudioNodePort): void;
  disconnect(): void;
}

export interface GainPort extends AudioNodePort {
  readonly gain: AudioParamPort;
}

/** A scheduled sound source (oscillator or noise buffer). */
export interface SourcePort extends AudioNodePort {
  start(time: number): void;
  stop(time: number): void;
  /** Called once when the source has stopped. */
  onEnded(callback: () => void): void;
}

export interface OscillatorPort extends SourcePort {
  readonly frequency: AudioParamPort;
}

export interface FilterPort extends AudioNodePort {
  readonly frequency: AudioParamPort;
}

export interface AudioBackend {
  /** Audio clock in seconds (`AudioContext.currentTime`). */
  currentTime(): number;
  /** True only while the context state is `running`. */
  isRunning(): boolean;
  readonly destination: AudioNodePort;
  createOscillator(wave: OscillatorWave, frequencyHz: number): OscillatorPort;
  createGain(initialGain: number): GainPort;
  /** White noise synthesized in code into a buffer of `durationS` seconds. */
  createNoise(durationS: number): SourcePort;
  createFilter(kind: FilterKind, frequencyHz: number, q: number): FilterPort;
}

class WebNode implements AudioNodePort {
  constructor(readonly node: AudioNode) {}

  connect(destination: AudioNodePort): void {
    if (!(destination instanceof WebNode)) throw new TypeError('foreign audio node');
    this.node.connect(destination.node);
  }

  disconnect(): void {
    try {
      this.node.disconnect();
    } catch {
      // Already disconnected.
    }
  }
}

class WebGain extends WebNode implements GainPort {
  readonly gain: AudioParamPort;

  constructor(node: GainNode) {
    super(node);
    this.gain = node.gain;
  }
}

class WebSource extends WebNode implements SourcePort {
  constructor(private readonly source: AudioScheduledSourceNode) {
    super(source);
  }

  start(time: number): void {
    this.source.start(time);
  }

  stop(time: number): void {
    try {
      this.source.stop(time);
    } catch {
      // Not started or already stopped; nothing can sound.
    }
  }

  onEnded(callback: () => void): void {
    this.source.addEventListener('ended', callback, { once: true });
  }
}

class WebOscillator extends WebSource implements OscillatorPort {
  readonly frequency: AudioParamPort;

  constructor(osc: OscillatorNode) {
    super(osc);
    this.frequency = osc.frequency;
  }
}

class WebFilter extends WebNode implements FilterPort {
  readonly frequency: AudioParamPort;

  constructor(node: BiquadFilterNode) {
    super(node);
    this.frequency = node.frequency;
  }
}

/** Web Audio adapter over one `AudioContext` (created by the SoundProvider, task 5.35). */
export function createWebAudioBackend(context: BaseAudioContext): AudioBackend {
  const destination = new WebNode(context.destination);
  return {
    currentTime: () => context.currentTime,
    isRunning: () => context.state === 'running',
    destination,
    createOscillator(wave, frequencyHz) {
      const osc = context.createOscillator();
      osc.type = wave;
      osc.frequency.value = frequencyHz;
      return new WebOscillator(osc);
    },
    createGain(initialGain) {
      const node = context.createGain();
      node.gain.value = initialGain;
      return new WebGain(node);
    },
    createNoise(durationS) {
      const length = Math.max(1, Math.ceil(context.sampleRate * durationS));
      const buffer = context.createBuffer(1, length, context.sampleRate);
      const data = buffer.getChannelData(0);
      // Decorative white noise; no randomness quality requirement.
      for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
      const source = context.createBufferSource();
      source.buffer = buffer;
      return new WebSource(source);
    },
    createFilter(kind, frequencyHz, q) {
      const node = context.createBiquadFilter();
      node.type = kind;
      node.frequency.value = frequencyHz;
      node.Q.value = q;
      return new WebFilter(node);
    },
  };
}
