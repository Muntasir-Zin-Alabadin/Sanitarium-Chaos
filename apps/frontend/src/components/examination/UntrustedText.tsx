'use client';

import type { ReactNode } from 'react';
import Box from '@mui/material/Box';

/**
 * Untrusted text (response bodies, stacks, AI text) as a single text node in <pre>
 * (Req 16.5). The `prose` variant (AI text) wraps on its surface. The `code` variant
 * (code, payloads, response bodies, stacks) is an inset CRT terminal: `crtGlass` behind
 * `crtText`, a dark bezel, an optional `crtTextMuted` label, and `white-space: pre` with
 * horizontal scroll so lines never wrap mid-statement.
 */
export function UntrustedText({
  text,
  testId,
  variant = 'prose',
  label,
}: {
  text: string;
  testId?: string;
  variant?: 'prose' | 'code';
  label?: string;
}) {
  if (variant === 'code') {
    return (
      <Box
        sx={{
          minWidth: 0,
          bgcolor: 'var(--sc-crt-glass)',
          // Dark bezel around the inset screen; text stays on the glass only (design 4.3.6).
          border: '4px solid var(--sc-casing-text)',
          borderRadius: 1.5,
        }}
      >
        {label !== undefined && (
          <Box
            component="p"
            sx={{
              m: 0,
              px: 1,
              pt: 0.5,
              color: 'var(--sc-crt-text-muted)',
              fontFamily: 'monospace',
              fontSize: '0.75rem',
              fontWeight: 700,
              letterSpacing: '0.08em',
            }}
          >
            {label}
          </Box>
        )}
        <Box
          component="pre"
          data-testid={testId}
          // The terminal scrolls in both directions; a tab stop lets keyboard users scroll it.
          tabIndex={0}
          sx={{
            m: 0,
            p: 1,
            maxHeight: 240,
            overflow: 'auto',
            whiteSpace: 'pre',
            fontFamily: 'monospace',
            fontSize: '0.875rem',
            color: 'var(--sc-crt-text)',
            bgcolor: 'var(--sc-crt-glass)',
          }}
        >
          {text}
        </Box>
      </Box>
    );
  }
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
