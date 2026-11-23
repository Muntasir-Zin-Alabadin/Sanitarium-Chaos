import type { ReactNode } from 'react';
import Box from '@mui/material/Box';

/**
 * Steel morgue-drawer frame around the AutopsyPanel (design 4.3.8.2): a thick border in
 * `casingTextMuted` on the casing. The frame holds no text and no extra graphic; the report
 * inside stays on chart paper.
 */
export function MorgueDrawerFrame({ children }: { children: ReactNode }) {
  return (
    <Box
      data-testid="morgue-drawer"
      sx={{
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1fr)',
        gap: 0.5,
        p: { xs: 0.75, sm: 1 },
        border: '6px solid var(--sc-casing-text-muted)',
        borderRadius: 1,
        bgcolor: 'var(--sc-casing)',
      }}
    >
      {children}
    </Box>
  );
}
