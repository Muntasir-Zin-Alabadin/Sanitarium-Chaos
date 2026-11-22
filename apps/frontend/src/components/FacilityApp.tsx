'use client';

import Box from '@mui/material/Box';
import Link from '@mui/material/Link';
import Typography from '@mui/material/Typography';
import { FACILITY_NAME } from '@sanitarium/contracts';
import { AwakeningGate } from '@/components/awakening/AwakeningGate';
import { SessionBootstrap } from '@/components/session/SessionBootstrap';
import { StatusArea } from '@/components/status/StatusArea';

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
  return (
    <>
      <Box sx={{ position: 'sticky', top: 0, zIndex: 'appBar' }}>
        <FacilityHeader />
        <StatusArea />
      </Box>
      <Box component="main">
        <AwakeningGate>
          <SessionBootstrap />
        </AwakeningGate>
      </Box>
    </>
  );
}
