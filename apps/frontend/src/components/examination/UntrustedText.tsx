'use client';

import type { ReactNode } from 'react';
import Box from '@mui/material/Box';

/**
 * Untrusted text (response bodies, stacks, AI text) as a single text node in <pre>
 * (Req 16.5). Wraps instead of scrolling sideways.
 */
export function UntrustedText({ text, testId }: { text: string; testId?: string }) {
  return (
    <Box
      component="pre"
      data-testid={testId}
      // A long body scrolls inside its 240 px box; a tab stop lets keyboard users scroll it.
      tabIndex={0}
      sx={{
        m: 0,
        p: 1,
        maxHeight: 240,
        overflowY: 'auto',
        overflowX: 'hidden',
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere',
        fontSize: '0.875rem',
        // The surface it sits on (casing or chart paper), never the room (design 4.3.6).
        bgcolor: 'background.paper',
        border: 1,
        borderColor: 'divider',
        borderRadius: 1,
      }}
    >
      {text}
    </Box>
  );
}

/** Native disclosure: keyboard operable without extra code. */
export function Disclosure({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <Box component="details" sx={{ minWidth: 0 }}>
      <Box component="summary" sx={{ cursor: 'pointer', color: 'text.secondary', py: 0.5 }}>
        {summary}
      </Box>
      {children}
    </Box>
  );
}
