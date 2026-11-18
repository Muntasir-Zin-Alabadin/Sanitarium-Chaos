'use client';

import { useSearchParams } from 'next/navigation';
import Typography from '@mui/material/Typography';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Reads `?patient=<uuid>`. Must render inside a Suspense boundary under static export. */
export function PatientQueryEcho() {
  const searchParams = useSearchParams();
  const raw = searchParams.get('patient');
  const patientId = raw !== null && UUID.test(raw) ? raw.toLowerCase() : null;

  return (
    <Typography variant="body2" data-testid="patient-query">
      {patientId === null ? 'No patient selected' : `Selected patient: ${patientId}`}
    </Typography>
  );
}
