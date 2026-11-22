import type { EkgPoint, EkgReading } from '@sanitarium/contracts';

// Bedside EKG beat strip and rhythm clock (design 4.3.5.1, Req 29.4, 29.12 to 29.17).
// Pure: no clock, no random values. Every slot comes from one recorded waveform point of
// `deriveEkgState`, except the PAUSE slots that ADVERSE inserts after an anomalous result.

export type BeatTemplate = 'NORMAL' | 'WEAK' | 'FLAT' | 'PAUSE';

export interface BeatSlot {
  readonly template: BeatTemplate;
  readonly durationMs: number;
  /** R-peak position as a share of the slot (0..1). */
  readonly rPeakAt: number;
  /** Index into `reading.waveform`; null for an inserted PAUSE. */
  readonly sourceIndex: number | null;
}

export type BeatRhythm = 'NONE' | 'REGULAR_60' | 'IRREGULAR_110' | 'FLAT';

export interface BeatStrip {
  readonly rhythm: BeatRhythm;
  readonly slots: readonly BeatSlot[];
  /** Sum of slot durations; 0 when there are no slots. */
  readonly loopMs: number;
  /** RECOVERED only: the latest recorded flatline result as one FLAT slot. */
  readonly history: readonly BeatSlot[] | null;
  /** Display rhythm text, shown with the "atmosphere" tag; never a measured vital. */
  readonly rateLabel: string | null;
}

/** Tag shown next to every rate label (Req 29.17). */
export const RATE_TAG = 'atmosphere';

export const REGULAR_SLOT_MS = 1000;
/** ADVERSE base slot: 60000 / 110 ms, so the slot rate is exactly 110 per minute. */
export const ADVERSE_MEAN_MS = 60000 / 110;
export const ADVERSE_MULTIPLIERS = [1.0, 0.85, 1.15] as const;

export const RATE_LABEL_60 = 'RHYTHM 60/MIN';
export const RATE_LABEL_110 = 'RHYTHM 110/MIN IRREGULAR';

/** R-peak positions of the drawn templates (design 4.3.5.1 template table). */
export const R_PEAK_AT: Readonly<Record<BeatTemplate, number>> = {
  NORMAL: 0.42,
  WEAK: 0.45,
  FLAT: 0,
  PAUSE: 0,
};

/** Template per recorded status: 2xx NORMAL, 4xx WEAK, everything else FLAT (Req 29.12). */
export function templateForStatus(status: number): BeatTemplate {
  if (status >= 200 && status <= 299) return 'NORMAL';
  if (status >= 400 && status <= 499) return 'WEAK';
  return 'FLAT';
}

function slot(template: BeatTemplate, durationMs: number, sourceIndex: number | null): BeatSlot {
  return { template, durationMs, rPeakAt: R_PEAK_AT[template], sourceIndex };
}

function strip(
  rhythm: BeatRhythm,
  slots: BeatSlot[],
  history: BeatSlot[] | null,
  rateLabel: string | null,
): BeatStrip {
  const loopMs = slots.reduce((sum, s) => sum + s.durationMs, 0);
  return { rhythm, slots, loopMs, history, rateLabel };
}

function regularSlots(points: readonly EkgPoint[]): BeatSlot[] {
  return points.map((p, i) => slot(templateForStatus(p.status), REGULAR_SLOT_MS, i));
}

/**
 * ADVERSE: one slot per result, a PAUSE after each anomalous result (the skipped beat of
 * Req 29.14). Result `i` gets the multiplier `[1.00, 0.85, 1.15][(status_i + i) mod 3]`, a
 * PAUSE the multiplier of the slot before it; then all durations are scaled so the mean slot
 * is exactly 60000 / 110 ms.
 */
function irregularSlots(points: readonly EkgPoint[]): BeatSlot[] {
  const raw: { template: BeatTemplate; factor: number; sourceIndex: number | null }[] = [];
  points.forEach((p, i) => {
    const factor = ADVERSE_MULTIPLIERS[(p.status + i) % 3]!;
    raw.push({ template: templateForStatus(p.status), factor, sourceIndex: i });
    if (p.anomalous) raw.push({ template: 'PAUSE', factor, sourceIndex: null });
  });
  if (raw.length === 0) return [];
  const sum = raw.reduce((total, r) => total + r.factor, 0);
  const scale = (ADVERSE_MEAN_MS * raw.length) / sum;
  return raw.map((r) => slot(r.template, r.factor * scale, r.sourceIndex));
}

/**
 * RECOVERED history: the latest recorded 5xx point (the Demo_Lab flatline is a recorded
 * 500), as one flat slot. Null when the waveform holds none.
 */
function historySlots(points: readonly EkgPoint[]): BeatSlot[] | null {
  for (let i = points.length - 1; i >= 0; i -= 1) {
    const status = points[i]!.status;
    if (status >= 500 && status <= 599) return [slot('FLAT', REGULAR_SLOT_MS, i)];
  }
  return null;
}

/** Beat strip for one reading, by EKG_State (design 4.3.5.1 rhythm table). */
export function buildBeatStrip(reading: Pick<EkgReading, 'state' | 'waveform'>): BeatStrip {
  const points = reading.waveform;
  switch (reading.state) {
    case 'IDLE':
      return strip('NONE', [], null, null);
    case 'STABLE':
      return strip('REGULAR_60', regularSlots(points), null, RATE_LABEL_60);
    case 'RECOVERED':
      return strip('REGULAR_60', regularSlots(points), historySlots(points), RATE_LABEL_60);
    case 'ADVERSE':
      return strip('IRREGULAR_110', irregularSlots(points), null, RATE_LABEL_110);
    case 'FLATLINE':
      return strip(
        'FLAT',
        points.map((_, i) => slot('FLAT', REGULAR_SLOT_MS, i)),
        null,
        null,
      );
  }
}

/**
 * Rhythm clock: the R-peak times of every NORMAL and WEAK slot in one loop starting at
 * `loopStart` (ms). The pen and the beep scheduler both read it (Req 28.11).
 */
export function beatTimes(beatStrip: BeatStrip, loopStart: number): number[] {
  return beatMarks(beatStrip, loopStart).map((m) => m.time);
}

export interface BeatMark {
  /** R-peak time, ms on the same clock as `loopStart`. */
  readonly time: number;
  readonly template: 'NORMAL' | 'WEAK';
}

/** `beatTimes` with the template of each beat, for the beep scheduler (design 4.3.7). */
export function beatMarks(beatStrip: BeatStrip, loopStart: number): BeatMark[] {
  const marks: BeatMark[] = [];
  let offset = loopStart;
  for (const s of beatStrip.slots) {
    if (s.template === 'NORMAL' || s.template === 'WEAK') {
      marks.push({ time: offset + s.rPeakAt * s.durationMs, template: s.template });
    }
    offset += s.durationMs;
  }
  return marks;
}
