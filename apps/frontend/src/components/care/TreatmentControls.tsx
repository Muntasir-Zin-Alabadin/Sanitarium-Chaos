'use client';

import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import type { TreatmentView } from '@sanitarium/contracts';
import {
  APPLY_TREATMENT_LABEL,
  SIMULATED_PATCH_NOTICE,
  treatmentCopy,
} from '@/lib/care/view-model';
import { revealOutlineSx } from '@/lib/use-reveal-section';
import type { TreatmentOpEntry } from '@/state/store';

/** Focus target after APPLY RECOMMENDED TREATMENT. */
export const TREATMENT_HEADING_ID = 'treatment-heading';

/**
 * Treatment controls for the Primary_Vulnerability finding (design 4.3.3, Req 17.1,
 * 17.5, 17.11, 17.12): names the single weakness resolved and says it is a simulated
 * patch. The applied state comes from the Patient's Treatment_State (Backend response).
 */
export function TreatmentControls({
  treatment,
  op,
  onApply,
  showApplyKey = true,
}: {
  treatment: TreatmentView;
  op: TreatmentOpEntry;
  onApply(): void;
  /** False in the Room, where the StepActionPanel owns the apply key (4.3.9.2). */
  showApplyKey?: boolean;
}) {
  const copy = treatmentCopy(treatment);
  const pending = op.pending === 'apply';
  return (
    <Paper
      component="section"
      aria-labelledby="treatment-heading"
      data-testid="treatment-controls"
      data-reveal-section=""
      sx={{
        p: 2,
        display: 'grid',
        gap: 1,
        gridTemplateColumns: 'minmax(0, 1fr)',
        ...revealOutlineSx,
      }}
    >
      <Typography
        variant="h6"
        component="h3"
        id={TREATMENT_HEADING_ID}
        tabIndex={-1}
        data-testid="treatment-heading"
      >
        Recommended treatment: {copy.title}
      </Typography>
      <Typography variant="body2" data-testid="treatment-resolves">
        {copy.resolvesText}
      </Typography>
      <Typography variant="body2" color="text.secondary" data-testid="simulated-patch-notice">
        {SIMULATED_PATCH_NOTICE}
      </Typography>
      <Typography variant="body2" data-testid="treatment-state">
        {copy.stateText}
      </Typography>
      {showApplyKey ? (
        <Box>
          <Button
            variant="contained"
            onClick={onApply}
            disabled={pending || op.pending !== null || copy.active}
          >
            {APPLY_TREATMENT_LABEL}
          </Button>
        </Box>
      ) : null}
      {pending ? (
        <Typography variant="body2" color="text.secondary">
          Applying the simulated patch.
        </Typography>
      ) : null}
      {copy.active ? (
        <Typography variant="body2" sx={{ fontWeight: 700 }} data-testid="treatment-active">
          Simulated patch active. Run Verify Cure to replay the stored payload.
        </Typography>
      ) : null}
    </Paper>
  );
}
