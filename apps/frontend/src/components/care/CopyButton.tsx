'use client';

import { useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { copyToClipboard } from '@/state/care-actions';

type CopyState = 'idle' | 'copied' | 'failed';

/**
 * Copies `text` (from state, never from the DOM) with the Clipboard API. The API is
 * touched only inside the click handler, so the static export prerender never sees it.
 */
export function CopyButton({
  label,
  text,
  testId,
}: {
  label: string;
  text: string;
  testId?: string;
}) {
  const [state, setState] = useState<CopyState>('idle');
  const onClick = () => {
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
    void copyToClipboard(text, clipboard).then((ok) => setState(ok ? 'copied' : 'failed'));
  };
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
      <Button size="small" variant="outlined" onClick={onClick} data-testid={testId}>
        {label}
      </Button>
      {state === 'idle' ? null : (
        <Typography variant="body2" color="text.secondary" data-testid="copy-status">
          {state === 'copied' ? 'Copied' : 'Copy not available; select the code instead.'}
        </Typography>
      )}
    </Box>
  );
}
