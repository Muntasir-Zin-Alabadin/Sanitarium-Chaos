import { ekgPointForStatus, type EkgPoint, type EkgState } from '@sanitarium/contracts';
import {
  ADVERSE_MEAN_MS,
  RATE_LABEL_110,
  RATE_LABEL_60,
  beatTimes,
  buildBeatStrip,
} from './beat-strip';

// Bedside EKG beat strip and rhythm clock (task 5.30, design 4.3.5.1).

const points = (...statuses: [number, boolean?][]): EkgPoint[] =>
  statuses.map(([status, anomalous]) => ekgPointForStatus(status, anomalous ?? false));
const read = (state: EkgState, waveform: EkgPoint[]) => ({ state, waveform });
const templates = (state: EkgState, waveform: EkgPoint[]) =>
  buildBeatStrip(read(state, waveform)).slots.map((s) => s.template);

describe('buildBeatStrip', () => {
  it('IDLE has no rhythm, no slots and no label', () => {
    expect(buildBeatStrip(read('IDLE', []))).toEqual({
      rhythm: 'NONE',
      slots: [],
      loopMs: 0,
      history: null,
      rateLabel: null,
    });
  });

  it('STABLE is 60 per minute with one template per recorded result', () => {
    const strip = buildBeatStrip(read('STABLE', points([200], [400], [201])));
    expect(strip.rhythm).toBe('REGULAR_60');
    expect(strip.slots.map((s) => [s.template, s.durationMs, s.sourceIndex])).toEqual([
      ['NORMAL', 1000, 0],
      ['WEAK', 1000, 1],
      ['NORMAL', 1000, 2],
    ]);
    expect(strip.loopMs).toBe(3000);
    expect(strip.rateLabel).toBe(RATE_LABEL_60);
    expect(strip.history).toBeNull();
  });

  it('ADVERSE inserts a PAUSE after each anomalous result and keeps the mean at 60000 / 110 ms', () => {
    const waveform = points([200], [400, true], [400], [200, true], [404]);
    expect(templates('ADVERSE', waveform)).toEqual([
      'NORMAL',
      'WEAK',
      'PAUSE',
      'WEAK',
      'NORMAL',
      'PAUSE',
      'WEAK',
    ]);
    const strip = buildBeatStrip(read('ADVERSE', waveform));
    expect(strip.rhythm).toBe('IRREGULAR_110');
    expect(strip.rateLabel).toBe(RATE_LABEL_110);
    expect(strip.loopMs / strip.slots.length).toBeCloseTo(ADVERSE_MEAN_MS, 9);
    // A PAUSE uses the multiplier of the slot before it, and the rhythm is irregular.
    expect(strip.slots[2]!.durationMs).toBeCloseTo(strip.slots[1]!.durationMs, 9);
    expect(new Set(strip.slots.map((s) => s.durationMs.toFixed(6))).size).toBeGreaterThan(1);
  });

  it('FLATLINE draws one flat slot per result and no complexes', () => {
    const strip = buildBeatStrip(read('FLATLINE', points([200], [500], [400])));
    expect(strip.rhythm).toBe('FLAT');
    expect(strip.slots.map((s) => s.template)).toEqual(['FLAT', 'FLAT', 'FLAT']);
    expect(strip.rateLabel).toBeNull();
    expect(beatTimes(strip, 0)).toEqual([]);
  });

  it('RECOVERED is 60 per minute and keeps the latest recorded flatline as history', () => {
    const strip = buildBeatStrip(read('RECOVERED', points([200], [500], [400], [200])));
    expect(strip.rhythm).toBe('REGULAR_60');
    expect(strip.history).toEqual([
      { template: 'FLAT', durationMs: 1000, rPeakAt: 0, sourceIndex: 1 },
    ]);
  });
});

describe('beatTimes', () => {
  it('returns R-peaks only for NORMAL and WEAK slots, offset by the loop start', () => {
    const strip = buildBeatStrip(read('STABLE', points([200], [500], [400])));
    expect(beatTimes(strip, 10_000)).toEqual([10_420, 12_450]);
  });

  it('skips PAUSE slots in ADVERSE', () => {
    const strip = buildBeatStrip(read('ADVERSE', points([400, true], [200])));
    expect(beatTimes(strip, 0)).toHaveLength(2);
  });
});
