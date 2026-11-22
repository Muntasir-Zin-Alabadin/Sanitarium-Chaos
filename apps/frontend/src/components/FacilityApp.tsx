'use client';

import Box from '@mui/material/Box';
import { AwakeningGate } from '@/components/awakening/AwakeningGate';
import { SessionBootstrap } from '@/components/session/SessionBootstrap';
import { StatusArea } from '@/components/status/StatusArea';

/**
 * The whole facility app on `/` (design 4.3.3): Awakening gate, then Session
 * initialization, then the facility UI. The Status_Area holds the page's single polite
 * live region and is mounted in every gate state.
 */
export function FacilityApp() {
  return (
    <>
      <StatusArea />
      <Box component="main">
        <AwakeningGate>
          <SessionBootstrap />
        </AwakeningGate>
      </Box>
    </>
  );
}
