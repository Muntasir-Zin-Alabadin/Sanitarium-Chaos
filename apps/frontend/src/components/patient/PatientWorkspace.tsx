'use client';

import { useEffect } from 'react';
import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import type { PatientView } from '@sanitarium/contracts';
import { ExaminationPanel } from '@/components/examination/ExaminationPanel';
import { ExecutionResultsView } from '@/components/examination/ExecutionResultsView';
import { FindingsList } from '@/components/examination/FindingsList';
import { TelemetryStatusLine } from '@/components/examination/TelemetryStatusLine';
import { getAppApiClient } from '@/lib/api/app-client';
import { browserDeps } from '@/state/browser-deps';
import {
  beginExamination,
  continueExamination,
  loadLatestExamination,
} from '@/state/examination-actions';
import { EMPTY_EXAMINATION_ENTRY, appStore, useAppStore } from '@/state/store';

/** Workspace of the admitted Patient (design 4.3.3). */
export function PatientWorkspace({ patient }: { patient: PatientView }) {
  const entry = useAppStore((s) => s.examination.byPatient[patient.id]) ?? EMPTY_EXAMINATION_ENTRY;
  const { view } = entry;
  const latestId = patient.latestExaminationId;

  useEffect(() => {
    if (latestId === undefined) return;
    void loadLatestExamination(appStore, getAppApiClient(), patient.id, browserDeps);
  }, [patient.id, latestId]);

  return (
    <Box
      component="section"
      aria-labelledby="workspace-heading"
      data-testid="patient-workspace"
      sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'minmax(0, 1fr)' }}
    >
      <Paper sx={{ p: 2, display: 'grid', gap: 0.5, gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <Typography variant="h5" component="h2" id="workspace-heading">
          Patient workspace: {patient.label}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
          {patient.method} {patient.route} (synthetic Demo_Lab patient)
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Treatment state: {patient.treatment.state}
        </Typography>
        <TelemetryStatusLine treatment={patient.treatment} view={view} />
      </Paper>
      <ExaminationPanel
        entry={entry}
        onBegin={() => void beginExamination(appStore, getAppApiClient(), patient.id, browserDeps)}
        onContinue={(examinationId) =>
          void continueExamination(
            appStore,
            getAppApiClient(),
            patient.id,
            examinationId,
            browserDeps,
          )
        }
      />
      {view === null ? null : (
        <Paper sx={{ p: 2, display: 'grid', gap: 2, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <ExecutionResultsView view={view} expectedBaseline={patient.expectedBaseline} />
          <FindingsList view={view} />
        </Paper>
      )}
    </Box>
  );
}
