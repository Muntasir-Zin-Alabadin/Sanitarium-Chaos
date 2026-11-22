import type { DecayStage } from '@sanitarium/contracts';
import { STAGE_DECORATIONS, VENT_STRIP_PX, decorProps, decorStyle } from './decor';

const SLATS = Array.from({ length: 8 }, (_, i) => 4 + i * 6);

/**
 * Vent slats and the small red casing badge in the 12 px vent strip along the top edge of a
 * casing (every stage). The casing must keep that strip free of text and controls (top
 * padding of at least 12 px). Parent: `position: relative`.
 */
export function VentSlats({ stage }: { stage: DecayStage }) {
  const decor = STAGE_DECORATIONS[stage];
  if (!decor.ventSlats) return null;
  return (
    <svg
      {...decorProps}
      data-decor="vent-slats"
      width="100%"
      height={VENT_STRIP_PX}
      style={{ ...decorStyle, position: 'absolute', top: 0, left: 0, right: 0 }}
    >
      {SLATS.map((x) => (
        <rect key={x} x={x} y="3" width="4" height="6" rx="1" fill="var(--sc-vent-shadow)" />
      ))}
      {decor.badge ? (
        <rect data-decor="badge" x="56" y="3" width="10" height="6" rx="1" fill="var(--sc-badge)" />
      ) : null}
    </svg>
  );
}
