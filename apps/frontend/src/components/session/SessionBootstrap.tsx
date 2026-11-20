'use client';

import { useEffect, useRef } from 'react';
import Box from '@mui/material/Box';
import { AwakeningScreen } from '@/components/awakening/AwakeningScreen';
import { CapacityNotice } from '@/components/awakening/CapacityNotice';
import { FacilityShell } from '@/components/facility/FacilityShell';
import { getAppApiClient } from '@/lib/api/app-client';
import { apiOrigin } from '@/components/awakening/AwakeningGate';
import { getBrowserTokenStore } from '@/lib/session/token-store';
import { outcomeFromError } from '@/state/awakening';
import { previousSessionWasLost, restoreSelection } from '@/state/gate-actions';
import { appStore, useAppStore } from '@/state/store';

interface HeldToken {
  /** The token came from browser storage (not generated on this page load). */
  fromStorage: boolean;
  /** A replacement after SESSION_EXPIRED was already made for this SESSION_INIT. */
  replaced: boolean;
}

/**
 * Session initialization (design 4.3.1, 4.3.3, Req 2.7, 21.13). After the readiness
 * probe succeeds it loads or generates the Session_Token (inside effects only), calls
 * POST /sessions and moves the gate to ACTIVE, CAPACITY or WAKING. On SESSION_EXPIRED it
 * uses a new token and shows "Your previous session expired". The facility UI mounts
 * only in ACTIVE.
 */
export function SessionBootstrap() {
  const gate = useAppStore((s) => s.gate);
  const { status, seq, replaceToken } = gate;
  const held = useRef<HeldToken | null>(null);

  useEffect(() => {
    if (status === 'READY') appStore.getState().dispatchGate({ type: 'OPEN', seq });
  }, [status, seq]);

  useEffect(() => {
    if (status !== 'SESSION_INIT') return undefined;
    const store = appStore.getState();
    const tokens = getBrowserTokenStore();
    if (replaceToken && held.current?.replaced !== true) {
      store.setToken(tokens.replace(), { previousExpired: true });
      held.current = { fromStorage: false, replaced: true };
    } else if (held.current === null || store.session.token === null) {
      const loaded = tokens.load();
      store.setToken(loaded);
      held.current = { fromStorage: !loaded.created, replaced: false };
    }

    let cancelled = false;
    getAppApiClient()
      .createSession()
      .then(
        ({ data }) => {
          if (cancelled) return;
          const current = appStore.getState();
          current.setSessionView(data);
          if (previousSessionWasLost(held.current?.fromStorage === true, data.created)) {
            current.setPreviousExpired(true);
          }
          held.current = { fromStorage: false, replaced: false };
          const restore = restoreSelection(
            window.location.search,
            data.patients.map((p) => p.id),
          );
          if (restore.kind === 'select')
            current.selectPatient(restore.patientId, { mirror: false });
          if (restore.kind === 'clear') current.selectPatient(null);
          current.dispatchGate({
            type: 'SESSION_RESULT',
            seq,
            outcome: { kind: 'ok' },
            now: Date.now(),
            random: Math.random(),
          });
        },
        (error: unknown) => {
          if (cancelled) return;
          appStore.getState().dispatchGate({
            type: 'SESSION_RESULT',
            seq,
            outcome: outcomeFromError(error, navigator.onLine !== false),
            now: Date.now(),
            random: Math.random(),
          });
        },
      );
    return () => {
      cancelled = true;
    };
  }, [status, seq, replaceToken]);

  if (status === 'ACTIVE') return <FacilityShell />;
  return (
    <Box sx={{ maxWidth: 960, mx: 'auto', p: { xs: 2, sm: 3 } }}>
      {status === 'CAPACITY' ? (
        <CapacityNotice waitMs={gate.waitMs} />
      ) : (
        <AwakeningScreen gate={gate} origin={apiOrigin()} onRetry={() => undefined} />
      )}
    </Box>
  );
}
