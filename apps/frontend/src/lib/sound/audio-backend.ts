// Audio backend port of the monitor sound engine (design 4.3.7, Req 27.29). The engine
// talks only to this port, so tests inject a recording fake. The Web Audio adapter uses
// oscillators and gain nodes only: no audio files, no `<audio>` element, no AudioWorklet.

export type OscillatorWave = 'sine' | 'triangle';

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

export interface OscillatorPort extends AudioNodePort {
  start(time: number): void;
  stop(time: number): void;
  /** Called once when the source has stopped. */
  onEnded(callback: () => void): void;
}

export interface AudioBackend {
  /** Audio clock in seconds (`AudioContext.currentTime`). */
  currentTime(): number;
  /** True only while the context state is `running`. */
  isRunning(): boolean;
  readonly destination: AudioNodePort;
  createOscillator(wave: OscillatorWave, frequencyHz: number): OscillatorPort;
  createGain(initialGain: number): GainPort;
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

class WebOscillator extends WebNode implements OscillatorPort {
  constructor(private readonly osc: OscillatorNode) {
    super(osc);
  }

  start(time: number): void {
    this.osc.start(time);
  }

  stop(time: number): void {
    try {
      this.osc.stop(time);
    } catch {
      // Not started or already stopped; nothing can sound.
    }
  }

  onEnded(callback: () => void): void {
    this.osc.addEventListener('ended', callback, { once: true });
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
  };
}
