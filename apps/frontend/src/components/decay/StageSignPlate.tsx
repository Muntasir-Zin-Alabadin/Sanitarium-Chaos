import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import {
  DECAY_STAGE_TEXT,
  STAINED_HISTORY_NOTE,
  WARD_DECAY_STAGE_TEXT,
  type DecayStage,
} from '@sanitarium/contracts';
import { signPlateSx } from '@/theme/sign-plate';

/** Shown on the Room plate after an effective reset (Req 27.17b, 19.5). */
export const RESET_STAGE_NOTE = 'RESET RECORDED. HISTORY WAS PRESERVED';

export interface StageSignPlateProps {
  readonly scope: 'room' | 'ward';
  readonly stage: DecayStage;
  /** The Room's EKG reading is the IDLE reset variant (an effective reset). */
  readonly reset?: boolean;
}

/**
 * Casing sign plate with the visible stage text (design 4.3.8.1, Req 27.11): an h2 with
 * "ROOM CONDITION: ..." or "WARD CONDITION: ...", plus "RECORDED HISTORY IS PRESERVED" in
 * STAINED and the history note after an effective reset.
 */
export function StageSignPlate({ scope, stage, reset = false }: StageSignPlateProps) {
  const text = scope === 'room' ? DECAY_STAGE_TEXT[stage] : WARD_DECAY_STAGE_TEXT[stage];
  const notes: string[] = [];
  if (stage === 'STAINED') notes.push(STAINED_HISTORY_NOTE);
  if (scope === 'room' && reset) notes.push(RESET_STAGE_NOTE);
  return (
    <Box
      data-testid="stage-sign-plate"
      sx={{ display: 'grid', gap: 0.5, justifyItems: 'start', minWidth: 0 }}
    >
      <Typography variant="h6" component="h2" data-testid="stage-text" sx={signPlateSx}>
        {text}
      </Typography>
      {notes.map((note) => (
        <Typography
          key={note}
          variant="body2"
          component="p"
          data-testid="stage-note"
          sx={{ ...signPlateSx, fontWeight: 600, m: 0 }}
        >
          {note}
        </Typography>
      ))}
    </Box>
  );
}
