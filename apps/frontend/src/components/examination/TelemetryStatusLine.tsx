'use client';

import Typography from '@mui/material/Typography';
import type {
  EkgState,
  ExaminationView,
  TreatmentView,
  VerificationView,
} from '@sanitarium/contracts';
import { CrtGlass } from '@/components/surfaces/Surfaces';
import { telemetryReading } from '@/lib/examination/view-model';

const STATE_COLOR: Readonly<Record<EkgState, string>> = {
  IDLE: 'text.secondary',
  RECOVERED: 'success.main',
  FLATLINE: 'error.main',
  ADVERSE: 'warning.main',
  STABLE: 'success.main',
};

/** Plain text telemetry status from recorded results (the large EKG comes later). */
export function TelemetryStatusLine({
  treatment,
  view,
  verifications = [],
}: {
  treatment: TreatmentView;
  view: ExaminationView | null;
  verifications?: readonly VerificationView[];
}) {
  const reading = telemetryReading(treatment, view, verifications);
  // A CRT readout: the state role colors appear only on `crtGlass` (Req 27.7).
  return (
    <CrtGlass sx={{ px: 1, py: 0.5 }}>
      <Typography
        variant="body1"
        data-testid="telemetry-status"
        data-telemetry={reading.note ?? reading.state}
        sx={{ fontWeight: 600, color: STATE_COLOR[reading.state] }}
      >
        Telemetry: {reading.text}
      </Typography>
    </CrtGlass>
  );
}
