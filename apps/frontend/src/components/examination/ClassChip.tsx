'use client';

import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import type { ClassDisplay, Tone } from '@/lib/examination/view-model';

export const TONE_COLOR: Readonly<Record<Tone, 'success' | 'warning' | 'error'>> = {
  healthy: 'success',
  adverse: 'warning',
  flatline: 'error',
};

/** Failure_Class chip: icon plus text plus color, never color alone (Req 28.2). */
export function ClassChip({ display }: { display: ClassDisplay }) {
  return (
    <Chip
      size="small"
      variant="outlined"
      color={TONE_COLOR[display.tone]}
      data-testid="class-chip"
      icon={
        <Box component="span" aria-hidden="true" sx={{ pl: 0.75, fontWeight: 700 }}>
          {display.icon}
        </Box>
      }
      label={display.text}
      // 14 px so the crimson text stays within the contrast rule (ui-ux.md).
      sx={{
        fontSize: '0.875rem',
        fontWeight: 600,
        height: 'auto',
        maxWidth: 'none',
        flexShrink: 0,
        '& .MuiChip-label': {
          whiteSpace: 'nowrap',
          overflowWrap: 'normal',
          wordBreak: 'normal',
          hyphens: 'none',
          py: 0.25,
          // Stacked-card layout (< 600 px): one line when it fits, else wrap at spaces only.
          '@media (max-width:599.95px)': { whiteSpace: 'normal' },
        },
        '@media (max-width:599.95px)': { maxWidth: '100%', flexShrink: 1 },
      }}
    />
  );
}
