'use client';

import type { ReactNode } from 'react';
import Box, { type BoxProps } from '@mui/material/Box';
import Paper, { type PaperProps } from '@mui/material/Paper';
import { ThemeProvider, useTheme, type Theme } from '@mui/material/styles';
import { DECORATIVE_COLORS } from '@/theme/stage-color-sets';
import { stageTheme, surfaceTheme, type StageThemeInfo } from '@/theme/theme';

// Surfaces of the 1980s hospital terminal (design 4.3.6): beige casings (the default
// theme), off-white chart paper with dark ink, and inset CRT readouts. Each surface
// switches the nested theme so text, links and keys take that surface's colors.

/** Stage and colors of the nearest stage theme; STERILE outside any stage theme. */
export function useStageInfo(): StageThemeInfo {
  const theme = useTheme() as Partial<Theme>;
  return theme.sc ?? stageTheme('STERILE').sc;
}

/** Off-white chart paper with dark ink (Patient charts, findings, Autopsy, Verify Cure). */
export function ChartPaper(props: PaperProps) {
  const sc = useStageInfo();
  return (
    <ThemeProvider theme={surfaceTheme(sc.stage, 'paper')}>
      <Paper {...props} />
    </ThemeProvider>
  );
}

/** Children rendered with the CRT theme without adding a glass box. */
export function OnCrt({ children }: { children: ReactNode }) {
  const sc = useStageInfo();
  return <ThemeProvider theme={surfaceTheme(sc.stage, 'crt')}>{children}</ThemeProvider>;
}

/**
 * Inset CRT screen: dark bezel, dark glass, phosphor text. The only surface on which the
 * state role colors appear (Req 27.7).
 */
export function CrtGlass({ sx, ...props }: BoxProps) {
  const sc = useStageInfo();
  const c = sc.colors;
  return (
    <ThemeProvider theme={surfaceTheme(sc.stage, 'crt')}>
      <Box
        data-surface="crt"
        {...props}
        sx={[
          {
            bgcolor: c.crtGlass,
            color: c.crtText,
            border: `3px solid ${c.casingText}`,
            borderRadius: 1,
            boxShadow: `inset 0 0 0 1px ${DECORATIVE_COLORS.crtGrid}`,
          },
          ...(Array.isArray(sx) ? sx : [sx]),
        ]}
      />
    </ThemeProvider>
  );
}
