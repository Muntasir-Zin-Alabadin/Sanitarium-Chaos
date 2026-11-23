'use client';

import Box from '@mui/material/Box';
import { useStageInfo } from '@/components/surfaces/Surfaces';
import { decorProps, decorStyle, type GutterSide } from './decor';
import { Smears } from './Smears';
import { Stains } from './Stains';
import { VentSlats } from './VentSlats';
import { Vignette } from './Vignette';

// Placement helpers (design 4.3.8.2): each draws the decorations of the nearest stage theme
// into one reserved band. The parent must be `position: relative` and keep the band free.

/**
 * One side gutter of the room layer: an absolutely positioned strip outside the scope box,
 * from the scope's edge to the viewport edge, as tall as the scope. It takes no layout
 * space; `<main>` clips its horizontal overflow (`overflow-x: clip`, no scroll). Shown from
 * the `md` breakpoint, where the gutter holds no text or control.
 */
function RoomGutter({ side }: { side: GutterSide }) {
  const { stage } = useStageInfo();
  return (
    <Box
      {...decorProps}
      data-decor="room-gutter"
      data-gutter={side}
      style={decorStyle}
      sx={{
        display: { xs: 'none', md: 'block' },
        position: 'absolute',
        top: 0,
        bottom: 0,
        width: 'calc((100vw - 100%) / 2)',
        ...(side === 'left' ? { right: '100%' } : { left: '100%' }),
      }}
    >
      <Stains stage={stage} side={side} />
      <Smears stage={stage} placement="room" side={side} />
    </Box>
  );
}

/** Room layer of a DecayScope: vignette on the room surface, stains and smears in the gutters. */
export function RoomDecor() {
  const { stage } = useStageInfo();
  return (
    <>
      <Vignette stage={stage} />
      <RoomGutter side="left" />
      <RoomGutter side="right" />
    </>
  );
}

/** The 12 px vent strip of a casing: vent slats and the bezel smear. */
export function CasingDecor() {
  const { stage } = useStageInfo();
  return (
    <>
      <VentSlats stage={stage} />
      <Smears stage={stage} placement="casing-bezel" />
    </>
  );
}

/** Surface styles that reserve the casing vent strip (12 px top padding at least). */
export const casingDecorSx = { position: 'relative', pt: 2 } as const;
