'use client';

import { useEffect, type ReactNode } from 'react';
import Box from '@mui/material/Box';
import { getAppApiClient } from '@/lib/api/app-client';
import { getApiBaseUrl } from '@/lib/api/base-url';
import { outcomeFromError, type CallOutcome, type GateStatus } from '@/state/awakening';
import { appStore, useAppStore } from '@/state/store';
import { AwakeningScreen } from './AwakeningScreen';

/** States in which the readiness check has not succeeded yet (Req 21.2). */
const PROBING: ReadonlySet<GateStatus> = new Set(['CHECKING', 'WAKING', 'FAILED']);

/** The public API origin for the diagnostics, or a placeholder when it is not configured. */
export function apiOrigin(): string {
  try {
    return getApiBaseUrl();
  } catch {
    return 'not configured';
  }
}

async function probe(): Promise<CallOutcome> {
  try {
    await getAppApiClient().probeReady();
    return { kind: 'http', status: 200 };
  } catch (error) {
    return outcomeFromError(error, navigator.onLine !== false);
  }
}

/**
 * Runs the Awakening machine's side effects (design 3.10): the readiness probe while
 * CHECKING and the scheduled waits while WAKING or CAPACITY. Until the probe succeeds it
 * renders the Awakening screen; afterwards it renders `children` (SessionBootstrap), which
 * mounts the facility UI only once the Session is ACTIVE. No probe runs while ACTIVE, so
 * there are no keep-alive pings (Req 21.10).
 */
export function AwakeningGate({ children }: { children: ReactNode }) {
  const gate = useAppStore((s) => s.gate);
  const { status, seq, waitMs, cycleStartedAtMs } = gate;

  useEffect(() => {
    appStore.getState().dispatchGate({ type: 'START', now: Date.now() });
  }, []);

  useEffect(() => {
    if (status !== 'CHECKING' || cycleStartedAtMs === null) return undefined;
    let cancelled = false;
    void probe().then((outcome) => {
      if (cancelled) return;
      appStore
        .getState()
        .dispatchGate({
          type: 'PROBE_RESULT',
          seq,
          outcome,
          now: Date.now(),
          random: Math.random(),
        });
    });
    return () => {
      cancelled = true;
    };
  }, [status, seq, cycleStartedAtMs]);

  useEffect(() => {
    if ((status !== 'WAKING' && status !== 'CAPACITY') || waitMs === null) return undefined;
    const timer = setTimeout(() => {
      appStore.getState().dispatchGate({ type: 'WAIT_ELAPSED', seq, now: Date.now() });
    }, waitMs);
    return () => clearTimeout(timer);
  }, [status, seq, waitMs]);

  if (!PROBING.has(status)) return <>{children}</>;
  return (
    <Box sx={{ maxWidth: 960, mx: 'auto', p: { xs: 2, sm: 3 } }}>
      <AwakeningScreen
        gate={gate}
        origin={apiOrigin()}
        onRetry={() => appStore.getState().dispatchGate({ type: 'RETRY', now: Date.now() })}
      />
    </Box>
  );
}
