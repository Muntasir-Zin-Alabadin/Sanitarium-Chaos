import type { DecayStage } from '@sanitarium/contracts';
import { PAPER_MARGIN_PX, STAGE_DECORATIONS, VENT_STRIP_PX, decorProps, decorStyle } from './decor';

/**
 * Tea-colored `stain` rings (STAINED, DIMMING, DARK). `paper-margin` fills the 24 px punched
 * left margin of a chart (the chart must reserve it with left padding); `casing-corner`
 * sits in the top-right corner of a casing's 12 px vent strip. Parent: `position: relative`.
 */
export function Stains({
  stage,
  placement,
}: {
  stage: DecayStage;
  placement: 'paper-margin' | 'casing-corner';
}) {
  if (!STAGE_DECORATIONS[stage].stains) return null;
  if (placement === 'casing-corner') {
    return (
      <svg
        {...decorProps}
        data-decor="stains"
        width={VENT_STRIP_PX * 3}
        height={VENT_STRIP_PX}
        viewBox="0 0 36 12"
        style={{ ...decorStyle, position: 'absolute', top: 0, right: 0 }}
      >
        <ellipse
          cx="22"
          cy="6"
          rx="9"
          ry="4.5"
          fill="none"
          stroke="var(--sc-stain)"
          strokeWidth="1.5"
        />
        <circle cx="31" cy="4" r="2" fill="var(--sc-stain)" opacity="0.6" />
      </svg>
    );
  }
  return (
    <svg
      {...decorProps}
      data-decor="stains"
      width={PAPER_MARGIN_PX}
      height="100%"
      style={{ ...decorStyle, position: 'absolute', top: 0, left: 0, bottom: 0 }}
    >
      <circle cx="12" cy="40" r="9" fill="none" stroke="var(--sc-stain)" strokeWidth="2" />
      <circle cx="10" cy="44" r="5" fill="var(--sc-stain)" opacity="0.35" />
      <circle cx="13" cy="120" r="7" fill="none" stroke="var(--sc-stain)" strokeWidth="1.5" />
    </svg>
  );
}
