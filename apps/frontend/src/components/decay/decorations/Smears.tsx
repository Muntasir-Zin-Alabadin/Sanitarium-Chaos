import type { DecayStage } from '@sanitarium/contracts';
import { STAGE_DECORATIONS, VENT_STRIP_PX, decorProps, decorStyle } from './decor';

/**
 * `smear` streaks, DARK only. `room` draws them on the room wall layer behind the opaque
 * casings (the scope's content must stack above it); `casing-bezel` draws one along the
 * 12 px vent strip of a casing. Parent: `position: relative`.
 */
export function Smears({
  stage,
  placement,
}: {
  stage: DecayStage;
  placement: 'room' | 'casing-bezel';
}) {
  if (!STAGE_DECORATIONS[stage].smears) return null;
  if (placement === 'casing-bezel') {
    return (
      <svg
        {...decorProps}
        data-decor="smears"
        width="30%"
        height={VENT_STRIP_PX}
        viewBox="0 0 100 12"
        preserveAspectRatio="none"
        style={{ ...decorStyle, position: 'absolute', top: 0, left: '8%' }}
      >
        <path
          d="M 0 3 q 30 5 60 1 q 20 -2 40 3"
          stroke="var(--sc-smear)"
          strokeWidth="3"
          fill="none"
        />
      </svg>
    );
  }
  return (
    <svg
      {...decorProps}
      data-decor="smears"
      width="100%"
      height="100%"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      style={{ ...decorStyle, position: 'absolute', inset: 0, zIndex: 0 }}
    >
      <path
        d="M 1.5 8 q 2 20 0.5 45 q -1 10 1.5 22"
        stroke="var(--sc-smear)"
        strokeWidth="1.2"
        fill="none"
      />
      <path d="M 98 26 q -1.5 18 0 40" stroke="var(--sc-smear)" strokeWidth="0.9" fill="none" />
    </svg>
  );
}
