import type { DecayStage } from '@sanitarium/contracts';
import { STAGE_DECORATIONS, decorProps, decorStyle } from './decor';

/**
 * Radial darkening of the room surface (0.45 in DIMMING, 0.70 in DARK, none otherwise).
 * It lies on the room layer, which carries no text, behind the opaque casings.
 */
export function Vignette({ stage }: { stage: DecayStage }) {
  const alpha = STAGE_DECORATIONS[stage].vignette;
  if (alpha === 0) return null;
  return (
    <span
      {...decorProps}
      data-decor="vignette"
      data-vignette-alpha={alpha}
      style={{
        ...decorStyle,
        position: 'absolute',
        inset: 0,
        zIndex: 0,
        background: `radial-gradient(ellipse at center, rgba(0, 0, 0, 0) 40%, rgba(0, 0, 0, ${alpha}) 100%)`,
      }}
    />
  );
}
