'use client';

import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import { CrtGlass } from '@/components/surfaces/Surfaces';
import { admissionCapacityText } from '@/lib/status/status-notices';
import { signPlateSx } from '@/theme/sign-plate';

/**
 * Themed capacity screen (Req 21.13, 25.3): Session creation was rejected with 429 or
 * 503 CAPACITY. The full notice is listed in the Status_Area; this casing repeats it on
 * a CRT readout. The gate retries by itself after the wait; there is no tight loop.
 */
export function CapacityNotice({ waitMs }: { waitMs: number | null }) {
  return (
    <Paper data-testid="capacity-notice" sx={{ p: { xs: 2, sm: 3 }, display: 'grid', gap: 1.5 }}>
      <Typography variant="h4" component="h1" sx={signPlateSx}>
        Admissions Temporarily Closed
      </Typography>
      <CrtGlass sx={{ p: 1.5 }}>
        <Typography variant="body1" sx={{ fontVariantNumeric: 'tabular-nums' }}>
          {admissionCapacityText(waitMs)}
        </Typography>
      </CrtGlass>
      <Typography variant="body2">This notice stays until a place is free.</Typography>
    </Paper>
  );
}
