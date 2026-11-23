'use client';

import type { CSSProperties } from 'react';
import Box from '@mui/material/Box';
import { ThemeProvider } from '@mui/material/styles';
import { AwakeningGate } from '@/components/awakening/AwakeningGate';
import { FacilityHeader } from '@/components/facility/FacilityHeader';
import { SessionBootstrap } from '@/components/session/SessionBootstrap';
import { SoundProvider } from '@/components/sound/SoundProvider';
import { StatusArea } from '@/components/status/StatusArea';
import { useAppStore } from '@/state/store';
import { stageCssVars, stageTheme } from '@/theme/theme';

/**
 * The whole facility app on `/` (design 4.3.3): sticky header with the Sound_Toggle and
 * the Status_Area directly under it, then the Awakening gate, Session initialization and
 * the facility UI. The Status_Area holds the page's single polite live region and is
 * mounted in every gate state.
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
      {/* `overflow-x: clip` (no scroll container): the room layer's side gutters reach the
          viewport edge without causing horizontal scroll. */}
      <Box component="main" sx={{ overflowX: 'clip' }}>
        <AwakeningGate>
          <SessionBootstrap />
        </AwakeningGate>
      </Box>
    </SoundProvider>
  );
}
