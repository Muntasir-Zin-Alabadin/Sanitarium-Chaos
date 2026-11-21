// Contrast unit test (design 4.3.6, Req 27.1, 27.2, 28.1). Computes WCAG 2.x
// contrast for every declared (foreground, background, size) pair.
import {
  DECLARED_PAIRS,
  contrastRatio,
  pairRatio,
  requiredRatio,
  usageViolations,
  type ContrastPair,
} from './contrast';
import { tokens } from './tokens';

const label = (p: ContrastPair): string =>
  p.kind === 'text'
    ? `${p.fg} on ${p.bg} (text ${p.sizePx}px${p.bold ? ' bold' : ''}, ${p.use})`
    : `${p.fg} on ${p.bg} (non-text, ${p.use})`;

describe('contrastRatio', () => {
  it('matches the WCAG reference values', () => {
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#777777')).toBeCloseTo(1, 5);
    // Known reference: #767676 on white is 4.54:1.
    expect(contrastRatio('#767676', '#FFFFFF')).toBeCloseTo(4.54, 2);
  });
});

describe('declared theme pairs', () => {
  it.each(DECLARED_PAIRS.map((p) => [label(p), p] as const))(
    '%s meets its WCAG threshold',
    (_name, pair) => {
      expect(pairRatio(pair)).toBeGreaterThanOrEqual(requiredRatio(pair));
    },
  );

  it.each(DECLARED_PAIRS.map((p) => [label(p), p] as const))(
    '%s follows the usage rules',
    (_name, pair) => {
      expect(usageViolations(pair)).toEqual([]);
    },
  );

  it('declares no pair with the decorative grid token', () => {
    expect(DECLARED_PAIRS.some((p) => p.fg === 'grid' || p.bg === 'grid')).toBe(false);
  });

  it('covers the required foregrounds on bg and panel', () => {
    for (const fg of ['text', 'textMuted', 'healthy', 'adverse', 'flatline', 'accent'] as const) {
      for (const bg of ['bg', 'panel'] as const) {
        expect(DECLARED_PAIRS.some((p) => p.kind === 'text' && p.fg === fg && p.bg === bg)).toBe(
          true,
        );
      }
    }
    expect(DECLARED_PAIRS.some((p) => p.fg === 'onHealthy' && p.bg === 'healthy')).toBe(true);
  });
});

describe('usage rules reject misuse', () => {
  it('rejects flatline text below 14 px', () => {
    const pair: ContrastPair = {
      kind: 'text',
      fg: 'flatline',
      bg: 'panel',
      sizePx: 12,
      bold: false,
      use: 'bad',
    };
    expect(usageViolations(pair)).toHaveLength(1);
  });

  it('rejects flatline on a lighter surface', () => {
    const pair: ContrastPair = {
      kind: 'text',
      fg: 'flatline',
      bg: 'text',
      sizePx: 16,
      bold: false,
      use: 'bad',
    };
    expect(usageViolations(pair)).toHaveLength(1);
  });

  it('rejects grid as a declared pair', () => {
    const pair: ContrastPair = { kind: 'nonText', fg: 'grid', bg: 'bg', use: 'bad' };
    expect(usageViolations(pair)).toHaveLength(1);
    expect(contrastRatio(tokens.grid, tokens.bg)).toBeLessThan(3);
  });
});
