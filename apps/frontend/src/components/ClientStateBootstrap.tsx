'use client';

import { useEffect } from 'react';
import Typography from '@mui/material/Typography';
import { MEMORY_ONLY_NOTICE, getBrowserTokenStore } from '@/lib/session/token-store';
import { readPatientParam } from '@/state/selection-url';
import { appStore, useAppStore } from '@/state/store';

/**
 * Loads the Session_Token and the `?patient=` selection after hydration. Browser
 * storage and window are read only inside this effect, so the prerendered HTML
 * never depends on them. Shows the memory-only notice when no storage works.
 */
export function ClientStateBootstrap() {
  const persistence = useAppStore((s) => s.session.persistence);

  useEffect(() => {
    const state = appStore.getState();
    if (state.session.token === null) state.setToken(getBrowserTokenStore().load());
    const patientId = readPatientParam(window.location.search);
    if (patientId !== null) state.selectPatient(patientId, { mirror: false });
  }, []);

  if (persistence !== 'memory') return null;
  return (
    <Typography variant="body2" color="warning.main" data-testid="session-memory-notice">
      {MEMORY_ONLY_NOTICE}
    </Typography>
  );
}
