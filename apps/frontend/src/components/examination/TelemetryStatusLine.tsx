'use client';

import Typography from '@mui/material/Typography';
import type { ExaminationView, TreatmentView } from '@sanitarium/contracts';
import { TELEMETRY_TEXT, telemetryState, type TelemetryState } from '@/lib/examination/view-model';

const STATE_COLOR: Readonly<Record<TelemetryState, string>> = {
  IDLE: 'text.secondary',
  RESET: 'text.secondary',
  FLATLINE: 'error.main',
  ADVERSE: 'warning.main',
  STABLE: 'success.main',
};

/** Plain text telemetry status from recorded results (the large EKG comes later). */
export function TelemetryStatusLine({
  treatment,
  view,
}: {
  treatment: TreatmentView;
  view: ExaminationView | null;
}) {
  const state = telemetryState(treatment, view);
  return (
    <Typography
      variant="body1"
      data-testid="telemetry-status"
      data-telemetry={state}
      sx={{ fontWeight: 600, color: STATE_COLOR[state] }}
    >
      Telemetry: {TELEMETRY_TEXT[state]}
    </Typography>
  );
}
