'use client';

import { useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Typography from '@mui/material/Typography';
import { CopyButton } from '@/components/care/CopyButton';
import { UntrustedText } from '@/components/examination/UntrustedText';

// Field Kit: a short explainer that localhost testing runs on the user's own machine
// through the standalone CLI, so the hosted backend never sends the request (this keeps
// server-side request forgery out of scope). Two copyable command blocks are shown.
//
// The dialog is a modal MUI Dialog: it traps focus, closes on Escape and returns focus to
// the trigger. No dangerouslySetInnerHTML; commands render as text in a CRT code block.

export const FIELD_KIT_TITLE = 'FIELD KIT: LOCAL CLI';
export const FIELD_KIT_HEADER_LABEL = 'FIELD KIT: LOCAL CLI';

/** The two commands shown in the kit, with the command text and a copy-button label. */
export const FIELD_KIT_COMMANDS = [
  {
    key: 'examine',
    title: 'Examine an endpoint',
    command: `npx sanitarium-cli examine http://localhost:3000/your-endpoint --body '{"example":"payload"}'`,
  },
  {
    key: 'replay',
    title: 'Replay saved crashes',
    command: 'npx sanitarium-cli replay',
  },
] as const;

/** The dialog body: explainer plus the two copyable command blocks. Portal-free, so it
 * renders in static markup for tests. */
export function FieldKitContent() {
  return (
    <Box data-testid="field-kit-content" sx={{ display: 'grid', gap: 2 }}>
      <Typography variant="body2" color="text.secondary">
        Localhost testing runs on your own machine through the command-line runner. The hosted
        backend never sends the request, so it cannot be pointed at internal addresses (this keeps
        server-side request forgery out of scope). npx downloads the runner the first time you use
        it. Crashing payloads are saved to the file .sanitarium-morgue.json in the folder you run it
        from.
      </Typography>
      {FIELD_KIT_COMMANDS.map(({ key, title, command }) => (
        <Box key={key} sx={{ display: 'grid', gap: 1 }}>
          <Typography variant="subtitle2" component="h3" sx={{ fontWeight: 700, m: 0 }}>
            {title}
          </Typography>
          <UntrustedText variant="code" text={command} testId={`field-kit-command-${key}`} />
          <CopyButton label="Copy command" text={command} testId={`field-kit-copy-${key}`} />
        </Box>
      ))}
    </Box>
  );
}

/** The Field Kit trigger plus its modal. `variant` styles the button for the header
 * (a secondary key) or the ward callout (also a secondary key). */
export function FieldKit({ testId = 'field-kit-open' }: { testId?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="outlined"
        size="small"
        color="inherit"
        data-key="secondary"
        data-testid={testId}
        onClick={() => setOpen(true)}
        sx={{ letterSpacing: '0.06em' }}
      >
        {FIELD_KIT_HEADER_LABEL}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        aria-labelledby="field-kit-title"
        data-testid="field-kit-dialog"
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle id="field-kit-title">{FIELD_KIT_TITLE}</DialogTitle>
        <DialogContent>
          <FieldKitContent />
          <Box sx={{ mt: 2, display: 'flex', justifyContent: 'flex-end' }}>
            <Button variant="outlined" color="inherit" onClick={() => setOpen(false)}>
              Close
            </Button>
          </Box>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The slim callout card shown below the Patient cards on the Admissions ward. */
export function FieldKitCallout() {
  return (
    <Box
      data-testid="field-kit-callout"
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 1.5,
        p: 1.5,
        border: 1,
        borderColor: 'divider',
        borderRadius: 1,
      }}
    >
      <Typography variant="body2" sx={{ mr: 'auto', m: 0 }}>
        Test an endpoint on your own machine with the local command-line runner.
      </Typography>
      <FieldKit testId="field-kit-open-ward" />
    </Box>
  );
}
