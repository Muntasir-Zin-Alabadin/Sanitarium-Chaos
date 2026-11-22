'use client';

import { useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import type { TreatmentOpEntry } from '@/state/store';

/**
 * Reset Patient with a confirm dialog (design 4.3.3, Req 19). The MUI Dialog is modal:
 * it traps focus, closes on Escape and returns focus to the Reset button.
 */
export function ResetControl({
  patientLabel,
  op,
  onConfirm,
  keyRole,
  inactive = false,
}: {
  patientLabel: string;
  op: TreatmentOpEntry;
  onConfirm(): void;
  /**
   * Key role in a StepActionPanel (design 4.3.9.2): the maroon primary key on step 7,
   * a secondary key otherwise. Omitted: the standalone Reset button.
   */
  keyRole?: 'primary' | 'secondary';
  /** `aria-disabled` and still focusable (an Examination is running, Req 27.34). */
  inactive?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const pending = op.pending === 'reset';
  const confirm = () => {
    setOpen(false);
    onConfirm();
  };
  const idleLabel = keyRole === 'primary' ? 'RESET PATIENT' : 'Reset Patient';
  return (
    <Box>
      <Button
        variant={keyRole === 'primary' ? 'contained' : 'outlined'}
        color={keyRole === 'primary' ? 'primary' : 'inherit'}
        onClick={() => {
          if (!inactive) setOpen(true);
        }}
        disabled={op.pending !== null}
        aria-disabled={inactive ? 'true' : undefined}
        data-key={keyRole}
        data-testid="reset-button"
      >
        {pending ? 'Resetting patient' : idleLabel}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        aria-labelledby="reset-dialog-title"
        aria-describedby="reset-dialog-text"
        data-testid="reset-dialog"
      >
        <DialogTitle id="reset-dialog-title">Reset {patientLabel}?</DialogTitle>
        <DialogContent>
          <DialogContentText id="reset-dialog-text">
            The patient returns to its initial vulnerable Treatment_State. Examinations, findings,
            autopsies and Verify Cure attempts are kept as history and marked BEFORE RESET.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button variant="outlined" color="inherit" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button variant="contained" color="primary" onClick={confirm}>
            Confirm reset
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
