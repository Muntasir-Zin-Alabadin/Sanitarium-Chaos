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
}: {
  patientLabel: string;
  op: TreatmentOpEntry;
  onConfirm(): void;
}) {
  const [open, setOpen] = useState(false);
  const pending = op.pending === 'reset';
  const confirm = () => {
    setOpen(false);
    onConfirm();
  };
  return (
    <Box>
      <Button
        variant="outlined"
        color="warning"
        onClick={() => setOpen(true)}
        disabled={op.pending !== null}
        data-testid="reset-button"
      >
        {pending ? 'Resetting patient' : 'Reset Patient'}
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
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="contained" color="warning" onClick={confirm}>
            Confirm reset
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
