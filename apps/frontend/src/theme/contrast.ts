// WCAG 2.x contrast helpers and the declared foreground/background pairs that
// the contrast test checks (design 4.3.6, Req 27.1, 27.2, 28.1).
import { tokens, type TokenName } from './tokens';

/** WCAG 2.x relative luminance of a `#RRGGBB` color. */
export function relativeLuminance(hex: string): number {
  const digits = /^#([0-9a-fA-F]{6})$/.exec(hex)?.[1];
  if (digits === undefined) throw new Error(`Expected #RRGGBB, got ${hex}`);
  const value = parseInt(digits, 16);
  const channel = (shift: number): number => {
    const c = ((value >> shift) & 0xff) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
}

/** WCAG 2.x contrast ratio, from 1 to 21, independent of argument order. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

export type ContrastPair =
  | { kind: 'text'; fg: TokenName; bg: TokenName; sizePx: number; bold: boolean; use: string }
  | { kind: 'nonText'; fg: TokenName; bg: TokenName; use: string };

/** WCAG large text: at least 24 px, or at least 18.66 px (14 pt) bold. */
export function isLargeText(sizePx: number, bold: boolean): boolean {
  return sizePx >= 24 || (bold && sizePx >= 18.66);
}

/** 4.5:1 for normal text, 3:1 for large text and non-text strokes (WCAG 1.4.3, 1.4.11). */
export function requiredRatio(pair: ContrastPair): number {
  if (pair.kind === 'nonText') return 3;
  return isLargeText(pair.sizePx, pair.bold) ? 3 : 4.5;
}

/** Surfaces crimson may sit on. Anything else counts as a lighter surface. */
const FLATLINE_SURFACES: readonly TokenName[] = ['bg', 'panel'];
export const FLATLINE_MIN_TEXT_PX = 14;

/**
 * Usage rules on top of the ratio check. Crimson is close to the 4.5:1 limit,
 * so it is declared only on bg/panel, and as text only at 14 px or larger.
 * `grid` is decorative and must never appear in a declared pair.
 * Returns a list of violations; empty means the pair is allowed.
 */
export function usageViolations(pair: ContrastPair): string[] {
  const out: string[] = [];
  if (pair.fg === 'grid' || pair.bg === 'grid') {
    out.push('grid is decorative and must not be a declared pair');
  }
  if (pair.fg === 'flatline') {
    if (!FLATLINE_SURFACES.includes(pair.bg)) {
      out.push(`flatline on ${pair.bg}: only allowed on bg or panel`);
    }
    if (pair.kind === 'text' && pair.sizePx < FLATLINE_MIN_TEXT_PX) {
      out.push(`flatline text at ${pair.sizePx} px: minimum is ${FLATLINE_MIN_TEXT_PX} px`);
    }
  }
  return out;
}

const SURFACES = ['bg', 'panel'] as const;

// Body text sizes: MUI body2 is 14 px, the smallest size used for these tokens.
const textOnSurfaces = (fg: TokenName, use: string): ContrastPair[] =>
  SURFACES.map((bg) => ({ kind: 'text', fg, bg, sizePx: 14, bold: false, use }));

const strokeOnSurfaces = (fg: TokenName, use: string): ContrastPair[] =>
  SURFACES.map((bg) => ({ kind: 'nonText', fg, bg, use }));

// `grid` is intentionally absent: it carries no information, so the 3:1
// non-text rule does not apply (it sits at about 1.2:1). It stays behind or
// outside text areas, or below 0.5 opacity where it passes under text, so it
// never lowers text contrast. `border` (dividers) is decorative for the same
// reason and is not declared either.
export const DECLARED_PAIRS: readonly ContrastPair[] = [
  ...textOnSurfaces('text', 'primary text'),
  ...textOnSurfaces('textMuted', 'secondary text'),
  ...textOnSurfaces('healthy', 'healthy state text'),
  ...textOnSurfaces('adverse', 'warning text'),
  ...textOnSurfaces('flatline', 'crash and error text (min 14 px)'),
  ...textOnSurfaces('accent', 'ward signs, headings, chart labels'),
  {
    kind: 'text',
    fg: 'onHealthy',
    bg: 'healthy',
    sizePx: 14,
    bold: true,
    use: 'green button label',
  },
  ...strokeOnSurfaces('healthy', 'waveform stroke and focus ring'),
  ...strokeOnSurfaces('adverse', 'waveform stroke'),
  ...strokeOnSurfaces('flatline', 'waveform stroke'),
];

export function pairRatio(pair: ContrastPair): number {
  return contrastRatio(tokens[pair.fg], tokens[pair.bg]);
}
