'use client';

import Box from '@mui/material/Box';
import { AwakeningGate } from '@/components/awakening/AwakeningGate';
import { SessionBootstrap } from '@/components/session/SessionBootstrap';
import { liveMessageFor } from '@/state/awakening';
import { useAppStore } from '@/state/store';

/** Hidden visually but read by screen readers. */
const visuallyHidden = {
  border: 0,
  clip: 'rect(0 0 0 0)',
  height: '1px',
  margin: '-1px',
  overflow: 'hidden',
  padding: 0,
  position: 'absolute',
  whiteSpace: 'nowrap',
  width: '1px',
} as const;

/**
 * The whole facility app on `/` (design 4.3.3): Awakening gate, then Session
 * initialization, then the facility UI. Holds the page's single polite live region.
 */
export function FacilityApp() {
  const status = useAppStore((s) => s.gate.status);
  const announcement = useAppStore((s) => s.announcement);
  // Facility messages (Examination progress and results) use the same single region.
  const message =
    status === 'ACTIVE' && announcement !== null ? announcement : liveMessageFor(status);
  return (
    <>
      <Box component="main">
        <AwakeningGate>
          <SessionBootstrap />
        </AwakeningGate>
      </Box>
      <Box aria-live="polite" role="status" data-testid="live-region" sx={visuallyHidden}>
        {message}
      </Box>
    </>
  );
}
