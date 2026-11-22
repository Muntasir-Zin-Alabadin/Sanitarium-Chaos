'use client';

import { useEffect, useRef } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Link from '@mui/material/Link';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import { HeartbeatTrace } from '@/components/HeartbeatTrace';
import { AWAKENING, AWAKENING_TITLE, describeGateError, type GateState } from '@/state/awakening';
import { signPlateSx } from '@/theme/sign-plate';
import { RotatingMessages } from './RotatingMessages';

export interface AwakeningScreenProps {
  gate: GateState;
  /** Target origin shown in the diagnostics (the public API origin). */
  origin: string;
  onRetry(): void;
}

const seconds = (ms: number) => `${Math.round(ms / 1000)} s`;

/**
 * Themed wait screen shown until the Session is ACTIVE (Req 21.2, 21.3, 21.7). It offers
 * no facility action; on FAILED it shows the Retry control and the diagnostics.
 */
export function AwakeningScreen({ gate, origin, onRetry }: AwakeningScreenProps) {
  const failed = gate.status === 'FAILED';
  const retryRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (failed) retryRef.current?.focus();
  }, [failed]);

  return (
    <Paper
      data-testid="awakening-screen"
      data-gate-status={gate.status}
      sx={{ p: { xs: 2, sm: 3 }, display: 'grid', gap: 2 }}
    >
      <Typography variant="h4" component="h1" sx={signPlateSx}>
        {AWAKENING_TITLE}
      </Typography>
      <HeartbeatTrace />
      <RotatingMessages />
      {failed ? (
        <Box sx={{ display: 'grid', gap: 1.5 }} data-testid="awakening-failed">
          <Typography variant="body1">
            Facility systems did not respond within {seconds(AWAKENING.maxWaitMs)}. The Backend may
            still be waking; try again.
          </Typography>
          <Box>
            {/* The one primary key of this panel (maroon key, design 4.3.5). */}
            <Button
              ref={retryRef}
              variant="contained"
              color="primary"
              data-key="primary"
              data-testid="awakening-retry"
              onClick={onRetry}
            >
              Retry
            </Button>
          </Box>
          <Box
            component="dl"
            data-testid="awakening-diagnostics"
            sx={{
              m: 0,
              display: 'grid',
              gridTemplateColumns: 'max-content minmax(0, 1fr)',
              columnGap: 2,
              rowGap: 0.5,
              '& dt': { color: 'text.secondary' },
              '& dd': { m: 0, overflowWrap: 'anywhere', fontVariantNumeric: 'tabular-nums' },
            }}
          >
            <dt>Target origin</dt>
            <dd>{origin}</dd>
            <dt>Last error</dt>
            <dd>{describeGateError(gate.lastError)}</dd>
            <dt>Attempts</dt>
            <dd>{gate.attempts}</dd>
            <dt>Elapsed</dt>
            <dd>{seconds(gate.failedElapsedMs ?? 0)}</dd>
            {gate.unexpectedCount > 0 ? (
              <>
                <dt>Unexpected responses</dt>
                <dd>{gate.unexpectedCount}</dd>
              </>
            ) : null}
          </Box>
        </Box>
      ) : null}
      <Link href="/help/">Help and execution mode limits</Link>
    </Paper>
  );
}
