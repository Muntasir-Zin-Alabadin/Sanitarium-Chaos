'use client';

import { useStageInfo } from '@/components/surfaces/Surfaces';
import { PAPER_MARGIN_PX } from './decor';
import { Smears } from './Smears';
import { Stains } from './Stains';
import { VentSlats } from './VentSlats';
import { Vignette } from './Vignette';

// Placement helpers (design 4.3.8.2): each draws the decorations of the nearest stage theme
// into one reserved band. The parent must be `position: relative` and keep the band free.

/** Room layer of a DecayScope: vignette and wall smears, behind the opaque casings. */
export function RoomDecor() {
  const { stage } = useStageInfo();
  return (
    <>
      <Vignette stage={stage} />
      <Smears stage={stage} placement="room" />
    </>
  );
}

/** The 12 px vent strip of a casing: vent slats, badge, corner stains, bezel smear. */
export function CasingDecor() {
  const { stage } = useStageInfo();
  return (
    <>
      <VentSlats stage={stage} />
      <Stains stage={stage} placement="casing-corner" />
      <Smears stage={stage} placement="casing-bezel" />
    </>
  );
}

/** The 24 px punched left margin of chart paper: stains. */
export function PaperMarginDecor() {
  const { stage } = useStageInfo();
  return <Stains stage={stage} placement="paper-margin" />;
}

/** Surface styles that reserve the casing vent strip (12 px top padding at least). */
export const casingDecorSx = { position: 'relative', pt: 2 } as const;

/** Surface styles that reserve the paper margin (left padding above 24 px). */
export const paperDecorSx = { position: 'relative', pl: `${PAPER_MARGIN_PX + 8}px` } as const;
