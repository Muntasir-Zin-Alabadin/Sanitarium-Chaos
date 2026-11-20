'use client';

import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';

/**
 * Themed capacity notice (Req 21.13, 25.3): Session creation was rejected with 429 or
 * 503 CAPACITY. The gate retries by itself after the wait; there is no tight loop.
 */
export function CapacityNotice({ waitMs }: { waitMs: number | null }) {
  const waitSeconds = Math.max(1, Math.round((waitMs ?? 0) / 1000));
  return (
    <Paper data-testid="capacity-notice" sx={{ p: { xs: 2, sm: 3 }, display: 'grid', gap: 1.5 }}>
      <Typography variant="h4" component="h1">
        Admissions Temporarily Closed
      </Typography>
      <Typography variant="body1">
        The facility is at capacity. A new admission attempt starts in about {waitSeconds} seconds.
      </Typography>
      <Typography variant="body2" color="text.secondary">
        No action is needed. This notice stays until a place is free.
      </Typography>
    </Paper>
  );
}
