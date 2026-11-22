import type { DecayStage } from '@sanitarium/contracts';
import { VIGNETTE_ALPHA } from '@/theme/stage-color-sets';

// Decoration rules (design 4.3.8.2, Req 27.15 to 27.20, 28.15). Every decoration is
// stylized SVG or a CSS gradient, `aria-hidden="true"` and `pointer-events: none`, and lives
// only in a reserved band: the room layer behind the opaque casings, the 12 px vent strip of
// a casing, or the 24 px punched left margin of chart paper. No text or control is placed
// in those bands, so a decoration never covers information.

/** Width of the vent strip along the top edge of a casing. */
export const VENT_STRIP_PX = 12;
/** Width of the punched left margin of chart paper. */
export const PAPER_MARGIN_PX = 24;

/** Common props of every decoration element. */
export const decorProps = {
  'aria-hidden': 'true',
  'data-decor': 'true',
} as const;

/**
 * Element id from `useId` usable in `url(#...)` (task 5.10): React ids may hold characters
 * that need escaping in a CSS url fragment, so keep only letters, digits, `-` and `_`.
 */
export function svgSafeId(prefix: string, reactId: string): string {
  return `${prefix}-${reactId.replace(/[^A-Za-z0-9_-]/g, '')}`;
}

/** Common style of every decoration element. */
export const decorStyle = { pointerEvents: 'none', userSelect: 'none' } as const;

export interface StageDecorations {
  readonly ventSlats: boolean;
  readonly badge: boolean;
  readonly stains: boolean;
  readonly smears: boolean;
  /** Vignette alpha at the room edges; 0 means no vignette. */
  readonly vignette: number;
}

/** The decorations of each stage (design 4.3.8.2 table). */
export const STAGE_DECORATIONS: Readonly<Record<DecayStage, StageDecorations>> = {
  STERILE: { ventSlats: true, badge: true, stains: false, smears: false, vignette: 0 },
  STAINED: { ventSlats: true, badge: true, stains: true, smears: false, vignette: 0 },
  DIMMING: {
    ventSlats: true,
    badge: true,
    stains: true,
    smears: false,
    vignette: VIGNETTE_ALPHA.DIMMING,
  },
  DARK: {
    ventSlats: true,
    badge: true,
    stains: true,
    smears: true,
    vignette: VIGNETTE_ALPHA.DARK,
  },
};
