import type { DecayStage } from '@sanitarium/contracts';
import { VIGNETTE_ALPHA } from '@/theme/stage-color-sets';

// Decoration rules (design 4.3.8.2, Req 27.15 to 27.20, 28.15). Every decoration is
// stylized SVG or a CSS gradient, `aria-hidden="true"` and `pointer-events: none`, and lives
// only in a reserved band: the room layer (the vignette on the room surface, stains and
// smears in the side gutters next to the content column) or the 12 px vent strip of a
// casing. No text or control is placed in those bands, and no decoration takes part in the
// layout, so a decoration never covers information or moves content.

/** Width of the vent strip along the top edge of a casing. */
export const VENT_STRIP_PX = 12;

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

/** Side gutter of the room layer, left or right of the content column. */
export type GutterSide = 'left' | 'right';

export interface StageDecorations {
  readonly ventSlats: boolean;
  readonly stains: boolean;
  readonly smears: boolean;
  /** Vignette alpha at the room edges; 0 means no vignette. */
  readonly vignette: number;
}

/** The decorations of each stage (design 4.3.8.2 table). */
export const STAGE_DECORATIONS: Readonly<Record<DecayStage, StageDecorations>> = {
  STERILE: { ventSlats: true, stains: false, smears: false, vignette: 0 },
  STAINED: { ventSlats: true, stains: true, smears: false, vignette: 0 },
  DIMMING: { ventSlats: true, stains: true, smears: false, vignette: VIGNETTE_ALPHA.DIMMING },
  DARK: { ventSlats: true, stains: true, smears: true, vignette: VIGNETTE_ALPHA.DARK },
};
