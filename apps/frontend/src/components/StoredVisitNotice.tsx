'use client';

import { useEffect, useState } from 'react';
import Typography from '@mui/material/Typography';

const STORAGE_KEY = 'sanitarium.gate.visits';

type StorageStatus = 'pending' | 'first' | 'returning' | 'unavailable';

const MESSAGES: Record<StorageStatus, string> = {
  pending: 'Checking browser storage...',
  first: 'Browser storage ready: first visit recorded',
  returning: 'Browser storage ready: previous visit found',
  unavailable: 'Browser storage unavailable: session will not survive a reload',
};

function readAndRecordVisit(): StorageStatus {
  try {
    const previous = window.localStorage.getItem(STORAGE_KEY);
    const count = Number.parseInt(previous ?? '0', 10);
    window.localStorage.setItem(STORAGE_KEY, String((Number.isFinite(count) ? count : 0) + 1));
    return previous === null ? 'first' : 'returning';
  } catch {
    return 'unavailable';
  }
}

/** Touches localStorage only inside an effect, so prerendered HTML stays stable. */
export function StoredVisitNotice() {
  const [status, setStatus] = useState<StorageStatus>('pending');

  useEffect(() => {
    // Intentional second render after hydration: the prerendered HTML must not
    // depend on browser storage (design 3.1), so the value is read here, once.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStatus(readAndRecordVisit());
  }, []);

  return (
    <Typography
      variant="body2"
      color="text.secondary"
      data-testid="storage-status"
      data-status={status}
    >
      {MESSAGES[status]}
    </Typography>
  );
}
