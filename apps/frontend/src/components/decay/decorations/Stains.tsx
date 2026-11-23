import { useId } from 'react';
import type { DecayStage } from '@sanitarium/contracts';
import { RaggedEdge } from './RaggedEdge';
import { STAGE_DECORATIONS, decorProps, decorStyle, svgSafeId, type GutterSide } from './decor';

/**
 * Tea-colored `stain` rings (STAINED, DIMMING, DARK) on the room wall, in one side gutter
 * of the room layer (`RoomGutter`). The rings keep their aspect ratio and shrink with a
 * narrow gutter. The rings carry a static ragged edge and a darker tide line (task 5.10).
 */
export function Stains({ stage, side }: { stage: DecayStage; side: GutterSide }) {
  const filterId = svgSafeId('sc-stain-edge', useId());
  if (!STAGE_DECORATIONS[stage].stains) return null;
  return (
    <svg
      {...decorProps}
      data-decor="stains"
      viewBox="0 0 48 64"
      style={{
        ...decorStyle,
        position: 'absolute',
        top: side === 'left' ? '14%' : '52%',
        left: '50%',
        width: 'min(56px, 80%)',
        height: 'auto',
        transform: 'translateX(-50%)',
      }}
    >
      <defs>
        <RaggedEdge id={filterId} />
      </defs>
      <g filter={`url(#${filterId})`}>
        <circle cx="24" cy="20" r="14" fill="none" stroke="var(--sc-stain)" strokeWidth="2" />
        <circle cx="24" cy="20" r="12" fill="none" stroke="var(--sc-stain)" opacity="0.4" />
        <circle cx="20" cy="25" r="7" fill="var(--sc-stain)" opacity="0.35" />
        <circle cx="30" cy="52" r="7" fill="none" stroke="var(--sc-stain)" strokeWidth="1.5" />
      </g>
    </svg>
  );
}
