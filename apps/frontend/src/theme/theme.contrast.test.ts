// Contrast unit test for the Stage_Color_Sets (design 4.3.6, Req 27.1, 27.6,
// 27.7, 28.1, 28.8, 28.9). Computes WCAG 2.x contrast for every declared pair
// in all four stages and both DIMMING levels, the trace strokes under the
// decorative CRT layers, the componentwise darkening rules and a 21-step
// sampling of every crossfade into DARK.
import { DECAY_STAGES, type DecayStage } from '@sanitarium/contracts';
import { componentwiseAtOrBelow, contrastRatio, mixHex, relativeLuminance } from './contrast';
import {
  DECLARED_PAIRS,
  DECORATIVE_COLORS,
  PAIR_THRESHOLD,
  STAGE_COLOR_SETS,
  stageColors,
  stageLevels,
  type DeclaredPair,
  type LightLevel,
  type StageColorName,
} from './stage-color-sets';

const floor2 = (x: number): number => Math.floor(x * 100) / 100;

const ratioOf = (p: DeclaredPair): number => {
  const c = stageColors(p.stage, p.level);
  return contrastRatio(c[p.fg], c[p.bg]);
};

const pairLabel = (p: DeclaredPair): string =>
  `${p.stage}${p.stage === 'DIMMING' ? ` ${p.level}` : ''}: ${p.fg} on ${p.bg} (${p.kind})`;

/** Every (stage, level) that exists: STERILE, STAINED, DIMMING high and low, DARK. */
const LIT_STATES: readonly (readonly [DecayStage, LightLevel])[] = DECAY_STAGES.flatMap((s) =>
  stageLevels(s).map((l) => [s, l] as const),
);

// Ratios listed in design 4.3.6, rounded down to two decimals. Columns:
// STERILE, STAINED, DIMMING high, DIMMING low, DARK.
const DESIGN_RATIOS: Readonly<Record<string, readonly number[]>> = {
  'casingText/casing': [10.97, 9.2, 8.73, 8.19, 8.03],
  'casingTextMuted/casing': [5.52, 5.16, 5.48, 5.14, 5.36],
  'control/casing': [5.55, 5.34, 5.55, 5.21, 5.36],
  'keyEdge/casing': [9.78, 8.2, 8.78, 8.24, 8.08],
  'focus/casing': [4.18, 3.51, 3.33, 3.13, 3.06],
  'ink/paper': [15.48, 13.2, 11.54, 10.55, 10.01],
  'inkMuted/paper': [8.05, 7.41, 7.12, 6.5, 6.56],
  'stampInk/paper': [8.37, 7.14, 6.24, 5.7, 5.41],
  'control/paper': [6.89, 6.75, 6.45, 5.89, 5.88],
  'focus/paper': [5.2, 4.43, 3.87, 3.54, 3.36],
  'keyLabel/key': [8.65, 8.65, 8.65, 8.65, 8.65],
  'tagText/tag': [10.71, 10.71, 10.71, 10.71, 10.71],
  'crtText/crtGlass': [14.71, 14.71, 14.71, 14.71, 14.71],
  'crtTextMuted/crtGlass': [7.55, 7.55, 7.55, 7.55, 7.55],
  'healthy/crtGlass': [13.27, 13.27, 13.27, 13.27, 13.27],
  'adverse/crtGlass': [10.67, 10.67, 10.67, 10.67, 10.67],
  'flatline/crtGlass': [6.22, 6.22, 6.22, 6.22, 6.22],
  'focus/crtGlass': [3.3, 3.3, 3.3, 3.3, 3.3],
};

const columnOf = (stage: DecayStage, level: LightLevel): number =>
  LIT_STATES.findIndex(([s, l]) => s === stage && l === level);

describe('contrastRatio', () => {
  it('matches the WCAG reference values', () => {
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#777777')).toBeCloseTo(1, 5);
    // Known reference: #767676 on white is 4.54:1.
    expect(contrastRatio('#767676', '#FFFFFF')).toBeCloseTo(4.54, 2);
  });
});

describe('declared Stage_Color_Set pairs', () => {
  it('covers all four stages, both DIMMING levels and every table row', () => {
    expect(LIT_STATES).toHaveLength(5);
    expect(DECLARED_PAIRS).toHaveLength(5 * Object.keys(DESIGN_RATIOS).length);
  });

  it.each(DECLARED_PAIRS.map((p) => [pairLabel(p), p] as const))(
    '%s meets its WCAG threshold',
    (_name, pair) => {
      expect(ratioOf(pair)).toBeGreaterThanOrEqual(PAIR_THRESHOLD[pair.kind]);
    },
  );

  it.each(DECLARED_PAIRS.map((p) => [pairLabel(p), p] as const))(
    '%s matches the ratio listed in design 4.3.6',
    (_name, pair) => {
      const listed = DESIGN_RATIOS[`${pair.fg}/${pair.bg}`]?.[columnOf(pair.stage, pair.level)];
      expect(floor2(ratioOf(pair))).toBe(listed);
    },
  );

  it('declares no pair on the room surface and state roles only on crtGlass', () => {
    for (const p of DECLARED_PAIRS) {
      expect(p.fg).not.toBe('room');
      expect(p.bg).not.toBe('room');
      if (['healthy', 'adverse', 'flatline'].includes(p.fg)) expect(p.bg).toBe('crtGlass');
    }
  });

  it('keeps the state role colors distinct from key, stampInk and decorative colors', () => {
    const roles = new Set(
      ['healthy', 'adverse', 'flatline'].map((n) => STAGE_COLOR_SETS.DARK[n as StageColorName]),
    );
    const others = [
      STAGE_COLOR_SETS.DARK.key,
      STAGE_COLOR_SETS.DARK.stampInk,
      ...Object.values(DECORATIVE_COLORS),
    ];
    for (const o of others) expect(roles.has(o)).toBe(false);
  });

  it('keeps the key body at 3:1 or more against casing in every stage and level', () => {
    for (const [s, l] of LIT_STATES) {
      const c = stageColors(s, l);
      expect(contrastRatio(c.key, c.casing)).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('CRT strokes under the decorative layers', () => {
  const c = stageColors('STERILE');
  it.each([
    ['healthy', 'crtSheen'],
    ['adverse', 'crtSheen'],
    ['flatline', 'crtSheen'],
    ['healthy', 'crtGrid'],
    ['adverse', 'crtGrid'],
    ['flatline', 'crtGrid'],
    ['crtText', 'crtGrid'],
  ] as const)('%s on %s meets 4.5:1', (fg, bg) => {
    expect(contrastRatio(c[fg], DECORATIVE_COLORS[bg])).toBeGreaterThanOrEqual(4.5);
  });
});

describe('componentwise darkening', () => {
  const SURFACES = ['room', 'casing', 'paper'] as const;

  it('DIMMING low is at or below high, and each flicker drop is under 0.10 luminance', () => {
    const high = stageColors('DIMMING', 'high');
    const low = stageColors('DIMMING', 'low');
    for (const s of SURFACES) {
      expect(componentwiseAtOrBelow(low[s], high[s])).toBe(true);
      expect(relativeLuminance(high[s]) - relativeLuminance(low[s])).toBeLessThan(0.1);
    }
  });

  it('DARK room, casing and paper are at or below every other stage and level', () => {
    const dark = stageColors('DARK');
    for (const [s, l] of LIT_STATES) {
      const c = stageColors(s, l);
      for (const surface of SURFACES) {
        expect(componentwiseAtOrBelow(dark[surface], c[surface])).toBe(true);
      }
    }
  });

  it('casing and paper keep a relative luminance of at least 0.50', () => {
    for (const [s, l] of LIT_STATES) {
      const c = stageColors(s, l);
      expect(relativeLuminance(c.casing)).toBeGreaterThanOrEqual(0.5);
      expect(relativeLuminance(c.paper)).toBeGreaterThanOrEqual(0.5);
    }
  });
});

describe('21-step crossfade sampling into DARK', () => {
  const dark = stageColors('DARK');
  const surfacePairs = DECLARED_PAIRS.filter(
    (p) => p.stage === 'DARK' && (p.bg === 'casing' || p.bg === 'paper'),
  );
  const sources = LIT_STATES.filter(([s]) => s !== 'DARK');

  it('keeps every DARK text and focus pair above its threshold at every step', () => {
    let worstText = Infinity;
    let worstFocus = Infinity;
    for (const [s, l] of sources) {
      const from = stageColors(s, l);
      for (let step = 0; step <= 20; step += 1) {
        const t = step / 20;
        for (const p of surfacePairs) {
          const bg = mixHex(from[p.bg], dark[p.bg], t);
          const ratio = contrastRatio(dark[p.fg], bg);
          expect(ratio).toBeGreaterThanOrEqual(PAIR_THRESHOLD[p.kind]);
          if (p.kind === 'text') worstText = Math.min(worstText, ratio);
          if (p.fg === 'focus') worstFocus = Math.min(worstFocus, ratio);
        }
      }
    }
    // Worst values listed in design 4.3.6.
    expect(floor2(worstText)).toBe(5.36);
    expect(floor2(worstFocus)).toBe(3.06);
  });
});
