import type {
  AudioBackend,
  AudioNodePort,
  AudioParamPort,
  FilterKind,
  FilterPort,
  GainPort,
  OscillatorPort,
  OscillatorWave,
  SourcePort,
} from '../audio-backend';

// Recording fake of the audio backend port (task 5.34). It keeps every node, start, stop and
// gain automation call, with a settable clock and context state. No sound is produced.

export type ParamEvent =
  | { readonly type: 'set'; readonly value: number; readonly time: number }
  | { readonly type: 'ramp'; readonly value: number; readonly time: number }
  | { readonly type: 'cancel'; readonly time: number };

export class FakeParam implements AudioParamPort {
  readonly events: ParamEvent[] = [];

  constructor(public value: number) {}

  setValueAtTime(value: number, time: number): void {
    this.events.push({ type: 'set', value, time });
    this.value = value;
  }

  linearRampToValueAtTime(value: number, time: number): void {
    this.events.push({ type: 'ramp', value, time });
    this.value = value;
  }

  cancelScheduledValues(time: number): void {
    this.events.push({ type: 'cancel', time });
  }

  /** Every value the param is set or ramped to, including the initial one. */
  targets(initial: number): number[] {
    return [initial, ...this.events.flatMap((e) => (e.type === 'cancel' ? [] : [e.value]))];
  }
}

class FakeNode implements AudioNodePort {
  readonly connections: AudioNodePort[] = [];
  disconnected = false;

  connect(destination: AudioNodePort): void {
    this.connections.push(destination);
  }

  disconnect(): void {
    this.disconnected = true;
  }
}

export class FakeGain extends FakeNode implements GainPort {
  readonly gain: FakeParam;

  constructor(readonly initial: number) {
    super();
    this.gain = new FakeParam(initial);
  }
}

export class FakeSource extends FakeNode implements SourcePort {
  startAt: number | null = null;
  readonly stops: number[] = [];
  private readonly ended: (() => void)[] = [];

  start(time: number): void {
    this.startAt = time;
  }

  stop(time: number): void {
    this.stops.push(time);
  }

  onEnded(callback: () => void): void {
    this.ended.push(callback);
  }

  /** The time this source stops sounding: the earliest stop call. */
  get stopAt(): number | null {
    return this.stops.length === 0 ? null : Math.min(...this.stops);
  }

  fireEnded(): void {
    for (const cb of this.ended.splice(0)) cb();
  }
}

export class FakeOscillator extends FakeSource implements OscillatorPort {
  readonly frequency: FakeParam;

  constructor(
    readonly wave: OscillatorWave,
    readonly frequencyHz: number,
  ) {
    super();
    this.frequency = new FakeParam(frequencyHz);
  }
}

export class FakeNoise extends FakeSource {
  constructor(readonly durationS: number) {
    super();
  }
}

export class FakeFilter extends FakeNode implements FilterPort {
  readonly frequency: FakeParam;

  constructor(
    readonly kind: FilterKind,
    readonly frequencyHz: number,
    readonly q: number,
  ) {
    super();
    this.frequency = new FakeParam(frequencyHz);
  }
}

export class FakeAudioBackend implements AudioBackend {
  now = 0;
  running = true;
  readonly destination = new FakeNode();
  readonly oscillators: FakeOscillator[] = [];
  readonly noises: FakeNoise[] = [];
  readonly filters: FakeFilter[] = [];
  readonly gains: FakeGain[] = [];

  /** Every source created: oscillators, then noise buffers. */
  get sources(): FakeSource[] {
    return [...this.oscillators, ...this.noises];
  }

  createNoise(durationS: number): FakeNoise {
    const noise = new FakeNoise(durationS);
    this.noises.push(noise);
    return noise;
  }

  createFilter(kind: FilterKind, frequencyHz: number, q: number): FakeFilter {
    const filter = new FakeFilter(kind, frequencyHz, q);
    this.filters.push(filter);
    return filter;
  }

  currentTime(): number {
    return this.now;
  }

  isRunning(): boolean {
    return this.running;
  }

  createOscillator(wave: OscillatorWave, frequencyHz: number): FakeOscillator {
    const osc = new FakeOscillator(wave, frequencyHz);
    this.oscillators.push(osc);
    return osc;
  }

  createGain(initialGain: number): FakeGain {
    const gain = new FakeGain(initialGain);
    this.gains.push(gain);
    return gain;
  }

  /** The master gain: the gain connected to the destination. */
  get master(): FakeGain | undefined {
    return this.gains.find((g) => g.connections.includes(this.destination));
  }
}
