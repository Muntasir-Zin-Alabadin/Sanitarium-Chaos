'use client';

import { useEffect, useMemo, useState } from 'react';
import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import type { PatientView, VerificationView } from '@sanitarium/contracts';
import { AutopsyPanel } from '@/components/care/AutopsyPanel';
import { EkgMonitor } from '@/components/ekg/EkgMonitor';
import { ResetControl } from '@/components/care/ResetControl';
import { TreatmentControls } from '@/components/care/TreatmentControls';
import { VerifyCurePanel } from '@/components/care/VerifyCurePanel';
import { ExaminationPanel } from '@/components/examination/ExaminationPanel';
import { ExecutionResultsView } from '@/components/examination/ExecutionResultsView';
import { FindingsList } from '@/components/examination/FindingsList';
import { TelemetryStatusLine } from '@/components/examination/TelemetryStatusLine';
import { getAppApiClient } from '@/lib/api/app-client';
import { primaryFinding, showApplyTreatment } from '@/lib/care/view-model';
import { telemetryReading } from '@/lib/examination/view-model';
import { browserDeps } from '@/state/browser-deps';
import {
  applyTreatment,
  loadFindingDetail,
  requestAutopsy,
  resetPatient,
  verifyCure,
} from '@/state/care-actions';
import {
  beginExamination,
  continueExamination,
  loadLatestExamination,
  resumeExamination,
} from '@/state/examination-actions';
import {
  EMPTY_EXAMINATION_ENTRY,
  EMPTY_FINDING_CARE,
  EMPTY_TREATMENT_OP,
  appStore,
  useAppStore,
} from '@/state/store';

/** Workspace of the admitted Patient (design 4.3.3). */
export function PatientWorkspace({ patient }: { patient: PatientView }) {
  const entry = useAppStore((s) => s.examination.byPatient[patient.id]) ?? EMPTY_EXAMINATION_ENTRY;
  const careByFinding = useAppStore((s) => s.care.byFinding);
  const op = useAppStore((s) => s.care.byPatient[patient.id]) ?? EMPTY_TREATMENT_OP;
  const [chosenId, setChosenId] = useState<string | null>(null);
  const { view } = entry;
  const latestId = patient.latestExaminationId;
  const primary = primaryFinding(view);
  const primaryId = primary?.id ?? null;

  useEffect(() => {
    if (latestId === undefined) return;
    void loadLatestExamination(appStore, getAppApiClient(), patient.id, browserDeps);
  }, [patient.id, latestId]);

  // The workspace mounts again once the gate is ACTIVE after a lost connection: re-send the
  // lost Examination request with its original clientRequestId (Req 7.11).
  const recover = entry.recover;
  useEffect(() => {
    if (!recover) return;
    void resumeExamination(appStore, getAppApiClient(), patient.id, browserDeps);
  }, [patient.id, recover]);

  // The stored Autopsy and Verify Cure attempts of the primary finding (after a reload).
  useEffect(() => {
    if (primaryId === null) return;
    void loadFindingDetail(appStore, getAppApiClient(), primaryId, browserDeps);
  }, [primaryId]);

  const verifications = useMemo(() => {
    const all: VerificationView[] = [];
    for (const finding of view?.findings ?? []) {
      all.push(...(careByFinding[finding.id]?.verifications ?? []));
    }
    return all;
  }, [view, careByFinding]);

  const testNameById = useMemo(
    () => new Map((view?.testCases ?? []).map((t) => [t.id, t.name])),
    [view],
  );

  const chosen = view?.findings.find((f) => f.id === chosenId) ?? primary;
  const chosenCare =
    chosen === null ? EMPTY_FINDING_CARE : (careByFinding[chosen.id] ?? EMPTY_FINDING_CARE);
  const chosenAutopsy = chosen === null ? null : (chosenCare.autopsy ?? chosen.autopsy ?? null);
  const client = () => getAppApiClient();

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
        <Typography variant="body2" color="text.secondary" data-testid="patient-treatment-state">
          Treatment state: {patient.treatment.state} (version {patient.treatment.version}, reset
          epoch {patient.treatment.resetEpoch})
        </Typography>
        <Box sx={{ pt: 1 }}>
          {/* The telemetry line below is the visible state text of this monitor. */}
          <EkgMonitor
            reading={telemetryReading(patient.treatment, view, verifications)}
            patientLabel={patient.label}
            variant="large"
            showText={false}
          />
        </Box>
        <TelemetryStatusLine
          treatment={patient.treatment}
          view={view}
          verifications={verifications}
        />
        <Box sx={{ pt: 1 }}>
          <ResetControl
            patientLabel={patient.label}
            op={op}
            onConfirm={() => void resetPatient(appStore, client(), patient.id, browserDeps)}
          />
        </Box>
        {op.notice === null ? null : (
          <Typography variant="body2" data-testid="treatment-notice">
            {op.notice}
          </Typography>
        )}
        {op.error === null ? null : (
          <Typography variant="body2" color="warning.main" data-testid="treatment-error">
            {op.error}
          </Typography>
        )}
      </Paper>
      <ExaminationPanel
        entry={entry}
        onBegin={() => void beginExamination(appStore, client(), patient.id, browserDeps)}
        onContinue={(examinationId) =>
          void continueExamination(appStore, client(), patient.id, examinationId, browserDeps)
        }
      />
      {view === null ? null : (
        <Paper sx={{ p: 2, display: 'grid', gap: 2, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <ExecutionResultsView view={view} expectedBaseline={patient.expectedBaseline} />
          <FindingsList
            view={view}
            currentResetEpoch={patient.treatment.resetEpoch}
            selectedFindingId={chosen?.id ?? null}
            onSelectAutopsy={setChosenId}
          />
        </Paper>
      )}
      {chosen === null || chosen.failureClass === 'VALID_REJECTION' ? null : (
        <AutopsyPanel
          finding={chosen}
          testName={testNameById.get(chosen.testCaseId) ?? 'Test'}
          entry={chosenCare}
          autopsy={chosenAutopsy}
          onRequest={() => void requestAutopsy(appStore, client(), chosen.id, browserDeps)}
        />
      )}
      {chosen !== null && showApplyTreatment(chosen, chosenAutopsy) ? (
        <TreatmentControls
          treatment={patient.treatment}
          op={op}
          onApply={() => void applyTreatment(appStore, client(), patient.id, browserDeps)}
        />
      ) : null}
      {primary === null ? null : (
        <VerifyCurePanel
          finding={primary}
          entry={careByFinding[primary.id] ?? EMPTY_FINDING_CARE}
          currentResetEpoch={patient.treatment.resetEpoch}
          testNameById={testNameById}
          onVerify={() => void verifyCure(appStore, client(), patient.id, primary.id, browserDeps)}
        />
      )}
    </Box>
  );
}
