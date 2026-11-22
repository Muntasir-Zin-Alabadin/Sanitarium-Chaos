'use client';

import type { CSSProperties } from 'react';
import Box from '@mui/material/Box';
import { ThemeProvider } from '@mui/material/styles';
import Link from '@mui/material/Link';
import Typography from '@mui/material/Typography';
import { FACILITY_NAME } from '@sanitarium/contracts';
import { AwakeningGate } from '@/components/awakening/AwakeningGate';
import { SessionBootstrap } from '@/components/session/SessionBootstrap';
import { SoundProvider } from '@/components/sound/SoundProvider';
import { StatusArea } from '@/components/status/StatusArea';
import { useAppStore } from '@/state/store';
import { stageCssVars, stageTheme } from '@/theme/theme';

/** Sticky facility header (design 4.3.3), rendered from the first screen. */
function FacilityHeader() {
  return (
    <Box
      component="header"
      data-testid="facility-header"
      sx={{
        bgcolor: 'background.paper',
        px: { xs: 2, sm: 3 },
        py: 1,
        display: 'flex',
        flexWrap: 'wrap',
        gap: 2,
        alignItems: 'baseline',
        justifyContent: 'space-between',
        borderBottom: 1,
        borderColor: 'divider',
      }}
    >
      <Typography component="p" variant="subtitle1" sx={{ fontWeight: 700, m: 0 }}>
        {FACILITY_NAME}
      </Typography>
      <Link href="/help/" variant="body2">
        Help
      </Link>
    </Box>
  );
}

/**
 * The whole facility app on `/` (design 4.3.3): sticky header with the Status_Area
 * directly under it, then the Awakening gate, Session initialization and the facility UI.
 * The Status_Area holds the page's single polite live region and is mounted in every gate
 * state.
 */
export function FacilityApp() {
  const active = useAppStore((s) => s.gate.status === 'ACTIVE');
  const viewStage = useAppStore((s) => s.viewStage);
  // The header and the Status_Area follow the view on screen; STERILE on the
  // Awakening_Screen (design 4.3.3).
  const stage = active ? viewStage : 'STERILE';
  return (
    <SoundProvider>
      <ThemeProvider theme={stageTheme(stage)}>
        <Box
          data-decay-stage={stage}
          style={stageCssVars(stage) as CSSProperties}
          sx={{ position: 'sticky', top: 0, zIndex: 'appBar' }}
        >
          <FacilityHeader />
          <StatusArea />
        </Box>
      </ThemeProvider>
      <Box component="main">
        <AwakeningGate>
          <SessionBootstrap />
        </AwakeningGate>
      </Box>
    </SoundProvider>
  );
}
