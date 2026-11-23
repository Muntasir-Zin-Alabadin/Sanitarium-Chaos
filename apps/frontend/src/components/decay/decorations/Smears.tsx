import { useId } from 'react';
import type { DecayStage } from '@sanitarium/contracts';
import { RaggedEdge } from './RaggedEdge';
import {
  STAGE_DECORATIONS,
  VENT_STRIP_PX,
  decorProps,
  decorStyle,
  svgSafeId,
  type GutterSide,
} from './decor';

/** Streak paths of one side gutter (viewBox 0 0 100 100, stretched to the gutter). */
const GUTTER_STREAKS: Readonly<Record<GutterSide, readonly { d: string; w: number }[]>> = {
  left: [
    { d: 'M 55 6 q 8 20 2 45 q -4 10 5 22', w: 5 },
    { d: 'M 64 10 q 6 16 1 34', w: 1.5 },
  ],
  right: [
    { d: 'M 45 24 q -6 18 0 40', w: 4 },
    { d: 'M 38 30 q -4 12 0 22', w: 1.5 },
  ],
};

/**
 * `smear` streaks, DARK only. `room` draws them on the room wall, in one side gutter of the
 * room layer (`side`); `casing-bezel` draws one along the 12 px vent strip of a casing.
 * Parent: `position: relative`. The streaks carry a static ragged edge and a faint drag
 * trail (task 5.10).
 */
export function Smears({
  stage,
  placement,
  side = 'left',
}: {
  stage: DecayStage;
  placement: 'room' | 'casing-bezel';
  side?: GutterSide;
}) {
  const filterId = svgSafeId('sc-smear-edge', useId());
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
        <defs>
          <RaggedEdge id={filterId} scale={2.5} />
        </defs>
        <g filter={`url(#${filterId})`}>
          <path
            d="M 0 3 q 30 5 60 1 q 20 -2 40 3"
            stroke="var(--sc-smear)"
            strokeWidth="3"
            fill="none"
          />
          <path
            d="M 6 8 q 24 3 46 0"
            stroke="var(--sc-smear)"
            strokeWidth="1"
            opacity="0.5"
            fill="none"
          />
        </g>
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
      style={{ ...decorStyle, position: 'absolute', inset: 0 }}
    >
      <defs>
        <RaggedEdge id={filterId} scale={1.5} />
      </defs>
      <g filter={`url(#${filterId})`}>
        {GUTTER_STREAKS[side].map(({ d, w }, i) => (
          <path
            key={d}
            d={d}
            stroke="var(--sc-smear)"
            strokeWidth={w}
            vectorEffect="non-scaling-stroke"
            opacity={i === 0 ? 1 : 0.5}
            fill="none"
          />
        ))}
      </g>
    </svg>
  );
}
