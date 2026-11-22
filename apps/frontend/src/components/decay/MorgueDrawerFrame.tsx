import type { ReactNode } from 'react';
import Box from '@mui/material/Box';
import { decorProps, decorStyle } from './decorations/decor';

/**
 * Steel morgue-drawer frame around the AutopsyPanel (design 4.3.8.2): a border in
 * `casingTextMuted`, a drawn handle and an empty label plate, all hidden graphics. The
 * frame holds no text; the report inside stays on chart paper.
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
      <svg
        {...decorProps}
        data-decor="morgue-drawer"
        width="120"
        height="18"
        viewBox="0 0 120 18"
        style={{ ...decorStyle, display: 'block', margin: '0 auto' }}
      >
        <rect
          x="0"
          y="4"
          width="22"
          height="10"
          fill="var(--sc-tag)"
          stroke="var(--sc-casing-text-muted)"
        />
        <rect
          x="34"
          y="4"
          width="60"
          height="10"
          rx="5"
          fill="none"
          stroke="var(--sc-casing-text-muted)"
          strokeWidth="3"
        />
      </svg>
      {children}
    </Box>
  );
}
