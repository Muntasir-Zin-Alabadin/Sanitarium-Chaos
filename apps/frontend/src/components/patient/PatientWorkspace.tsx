'use client';

import { useEffect, useMemo, useState } from 'react';
import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import {
  PRIMARY_UNTREATED_IS_CRASH,
  deriveDecayStage,
  deriveJourneyStep,
  type ExaminationView,
  type JourneyAction,
  type PatientView,
  type VerificationView,
} from '@sanitarium/contracts';
import { AutopsyPanel } from '@/components/care/AutopsyPanel';
import { DecayScope } from '@/components/decay/DecayScope';
import { MorgueDrawerFrame } from '@/components/decay/MorgueDrawerFrame';
import {
  CasingDecor,
  PaperMarginDecor,
  casingDecorSx,
  paperDecorSx,
} from '@/components/decay/decorations/SurfaceDecor';
import { PatientStamp } from '@/components/decay/Stamp';
import { ChartPaper } from '@/components/surfaces/Surfaces';
import { BedsideEkg } from '@/components/ekg/BedsideEkg';
import { useRoomSound } from '@/components/sound/SoundProvider';
import { TreatmentControls } from '@/components/care/TreatmentControls';
import { VerifyCurePanel } from '@/components/care/VerifyCurePanel';
import { WATCHER_RAIL_PX, Watcher } from '@/components/watcher/Watcher';
import { ForensicWhispers } from '@/components/whispers/ForensicWhispers';
import { Reveal } from '@/components/motion/Reveal';
import { useInView } from '@/lib/use-in-view';
import { ExaminationPanel } from '@/components/examination/ExaminationPanel';
import { ResultsOverview } from '@/components/examination/ResultsOverview';
import { TelemetryStatusLine } from '@/components/examination/TelemetryStatusLine';
import { JourneyStepBar } from '@/components/journey/JourneyStepBar';
import { StepActionPanel } from '@/components/journey/StepActionPanel';
import { getAppApiClient } from '@/lib/api/app-client';
import { signPlateSx } from '@/theme/sign-plate';
import { primaryFinding, showApplyTreatment } from '@/lib/care/view-model';
import { telemetryReading } from '@/lib/examination/view-model';
import { buildJourneyInput, latestTerminalView } from '@/lib/journey/journey-input';
import { journeySummary } from '@/lib/journey/summaries';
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

/** A Room casing with its reserved vent strip (design 4.3.8.2). */
const casingSx = {
  p: 2,
  ...casingDecorSx,
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
} as const;

/** Stable empty inputs of the whispers before an Examination is loaded. */
const NO_FINDINGS: ExaminationView['findings'] = [];
const NO_TEST_CASES: ExaminationView['testCases'] = [];

/**
 * Room grid: the sign plate and the content in the first column; from `md` the Watcher has
 * a reserved right rail spanning both rows, so the eye never covers text or a control.
 */
const roomGridSx = {
  gridTemplateColumns: { md: `minmax(0, 1fr) ${WATCHER_RAIL_PX}px` },
  '& > :not([data-decor]):not([data-watcher-rail])': { gridColumn: { md: '1' } },
  '& > [data-watcher-rail]': { gridColumn: { md: '2' }, gridRow: { md: '1 / span 2' } },
  '& > [data-room-content]': { gridRow: { md: '2' } },
} as const;

/**
 * The latest terminal Examination this Room has seen. While a new Examination runs (its
 * view is RUNNING), the previously held terminal view is kept (Req 27.34). The held value
 * is derived during render from the previous one, so no effect is needed.
 */
function useLatestTerminalView(view: ExaminationView | null): ExaminationView | null {
  const [held, setHeld] = useState(() => ({
    seen: view,
    terminal: latestTerminalView(view, null),
  }));
  if (held.seen !== view) {
    setHeld({ seen: view, terminal: latestTerminalView(view, held.terminal) });
  }
  return latestTerminalView(view, held.terminal);
}

/** Room of the open Patient (design 4.3.3, 4.3.9). */
export function PatientWorkspace({ patient }: { patient: PatientView }) {
  const entry = useAppStore((s) => s.examination.byPatient[patient.id]) ?? EMPTY_EXAMINATION_ENTRY;
  const careByFinding = useAppStore((s) => s.care.byFinding);
  const op = useAppStore((s) => s.care.byPatient[patient.id]) ?? EMPTY_TREATMENT_OP;
  const [chosenId, setChosenId] = useState<string | null>(null);
  // The Watcher closes its eye while the Autopsy panel is open on screen (decorative).
  const [autopsyRef, autopsyOpen] = useInView<HTMLDivElement>();
  const { view } = entry;
  const terminalView = useLatestTerminalView(view);
  const latestId = patient.latestExaminationId;
  const primary = primaryFinding(terminalView);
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

  const polling = entry.poll !== null && entry.poll.state.phase !== 'STOPPED';
  const running = entry.pending || entry.resend !== null || polling || view?.status === 'RUNNING';

  const verifications = useMemo(() => {
    const all: VerificationView[] = [];
    for (const finding of terminalView?.findings ?? []) {
      all.push(...(careByFinding[finding.id]?.verifications ?? []));
    }
    return all;
  }, [terminalView, careByFinding]);
  const reading = useMemo(
    () => telemetryReading(patient.treatment, terminalView, verifications),
    [patient.treatment, terminalView, verifications],
  );
  // One rhythm clock for the large pen trace and its beeps (design 4.3.7).
  const [loopStart] = useState(() => performance.now());
  useRoomSound(reading, loopStart);
  const journey = deriveJourneyStep(
    buildJourneyInput({ patient, terminalView, careByFinding, running }),
  );
  const summary = journeySummary({
    journey,
    terminalView,
    ekgState: reading.state,
    treatment: patient.treatment,
    verifications,
  });

  const testNameById = useMemo(
    () => new Map((terminalView?.testCases ?? []).map((t) => [t.id, t.name])),
    [terminalView],
  );

  const chosen = terminalView?.findings.find((f) => f.id === chosenId) ?? primary;
  const chosenCare =
    chosen === null ? EMPTY_FINDING_CARE : (careByFinding[chosen.id] ?? EMPTY_FINDING_CARE);
  const chosenAutopsy = chosen === null ? null : (chosenCare.autopsy ?? chosen.autopsy ?? null);
  const client = () => getAppApiClient();
  const begin = () => void beginExamination(appStore, client(), patient.id, browserDeps);
  const continueFrom = (examinationId: string) =>
    void continueExamination(appStore, client(), patient.id, examinationId, browserDeps);

  const onAction = (action: Exclude<JourneyAction, 'RESET_PATIENT'>) => {
    switch (action) {
      case 'START_EXAMINATION':
      case 'NEW_EXAMINATION':
        begin();
        return;
      case 'CONTINUE_EXAMINATION':
        if (terminalView !== null) continueFrom(terminalView.id);
        return;
      case 'AUTOPSY':
        if (primary === null) return;
        setChosenId(primary.id);
        void requestAutopsy(appStore, client(), primary.id, browserDeps);
        return;
      case 'APPLY_TREATMENT':
        void applyTreatment(appStore, client(), patient.id, browserDeps);
        return;
      case 'VERIFY_CURE':
        if (primary === null) return;
        void verifyCure(appStore, client(), patient.id, primary.id, browserDeps);
        return;
    }
  };

  return (
    <DecayScope
      component="section"
      aria-labelledby="workspace-heading"
      data-testid="patient-workspace"
      sx={roomGridSx}
      scope="room"
      stage={deriveDecayStage(reading)}
      patientLabel={patient.label}
      viewKey={patient.id}
      isView
      settled={
        (latestId === undefined || terminalView !== null) &&
        (primaryId === null || careByFinding[primaryId]?.loaded === true)
      }
      reset={reading.note === 'RESET'}
    >
      <Watcher reading={reading} patientLabel={patient.label} autopsyOpen={autopsyOpen} />
      <Box
        data-room-content=""
        sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'minmax(0, 1fr)', minWidth: 0 }}
      >
        <Paper sx={{ ...casingSx, gap: 1.5 }}>
          <CasingDecor />
          <Typography variant="h5" component="h2" id="workspace-heading" sx={signPlateSx}>
            Patient workspace: {patient.label}
          </Typography>
          <JourneyStepBar
            placement="room"
            journey={journey}
            primaryIsCrash={PRIMARY_UNTREATED_IS_CRASH[patient.seedKey]}
          />
          <StepActionPanel
            journey={journey}
            summary={summary}
            patientLabel={patient.label}
            op={op}
            onAction={onAction}
            onReset={() => void resetPatient(appStore, client(), patient.id, browserDeps)}
            onNewExamination={begin}
          />
        </Paper>
        <Paper sx={{ ...casingSx, gap: 0.5 }}>
          <CasingDecor />
          {/* Patient chart: the stamp sits in its header band only while FLATLINE. */}
          <ChartPaper
            data-testid="patient-chart"
            sx={{
              p: 1.5,
              ...paperDecorSx,
              display: 'grid',
              gap: 0.5,
              gridTemplateColumns: 'minmax(0, 1fr)',
            }}
          >
            <PaperMarginDecor />
            <PatientStamp ekgState={reading.state} />
            <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
              {patient.method} {patient.route} (synthetic Demo_Lab patient)
            </Typography>
            <Typography
              variant="body2"
              color="text.secondary"
              data-testid="patient-treatment-state"
            >
              Treatment state: {patient.treatment.state} (version {patient.treatment.version}, reset
              epoch {patient.treatment.resetEpoch})
            </Typography>
          </ChartPaper>
          <Box sx={{ pt: 1 }}>
            <BedsideEkg
              reading={reading}
              patientLabel={patient.label}
              variant="large"
              loopStart={loopStart}
            />
          </Box>
          <TelemetryStatusLine
            treatment={patient.treatment}
            view={terminalView}
            verifications={verifications}
          />
          {op.notice === null ? null : (
            <Typography variant="body2" data-testid="treatment-notice">
              {op.notice}
            </Typography>
          )}
          {op.error === null ? null : (
            <Typography variant="body2" sx={{ fontWeight: 700 }} data-testid="treatment-error">
              {op.error}
            </Typography>
          )}
        </Paper>
        <ExaminationPanel entry={entry} />
        {terminalView === null ? null : (
          <Reveal>
            <Paper sx={{ ...casingSx, gap: 2 }}>
              <CasingDecor />
              <ResultsOverview
                view={terminalView}
                currentResetEpoch={patient.treatment.resetEpoch}
                careByFinding={careByFinding}
                expectedBaseline={patient.expectedBaseline}
                inactive={running}
                selectedFindingId={chosen?.id ?? null}
                onSelectAutopsy={setChosenId}
                onVerifyCure={(findingId) =>
                  void verifyCure(appStore, client(), patient.id, findingId, browserDeps)
                }
                onContinue={continueFrom}
              />
            </Paper>
          </Reveal>
        )}
        <ForensicWhispers
          findings={terminalView?.findings ?? NO_FINDINGS}
          testCases={terminalView?.testCases ?? NO_TEST_CASES}
          currentResetEpoch={patient.treatment.resetEpoch}
        />
        {chosen === null || chosen.failureClass === 'VALID_REJECTION' ? null : (
          <Box ref={autopsyRef} sx={{ minWidth: 0 }}>
            <Reveal>
              <MorgueDrawerFrame>
                <AutopsyPanel
                  finding={chosen}
                  testName={testNameById.get(chosen.testCaseId) ?? 'Test'}
                  entry={chosenCare}
                  autopsy={chosenAutopsy}
                  onRequest={() => void requestAutopsy(appStore, client(), chosen.id, browserDeps)}
                />
              </MorgueDrawerFrame>
            </Reveal>
          </Box>
        )}
        {chosen !== null && showApplyTreatment(chosen, chosenAutopsy) ? (
          <TreatmentControls
            treatment={patient.treatment}
            op={op}
            onApply={() => void applyTreatment(appStore, client(), patient.id, browserDeps)}
            showApplyKey={false}
          />
        ) : null}
        {primary === null ? null : (
          <VerifyCurePanel
            finding={primary}
            entry={careByFinding[primary.id] ?? EMPTY_FINDING_CARE}
            currentResetEpoch={patient.treatment.resetEpoch}
            testNameById={testNameById}
            onVerify={() =>
              void verifyCure(appStore, client(), patient.id, primary.id, browserDeps)
            }
            showVerifyKey={false}
          />
        )}
      </Box>
    </DecayScope>
  );
}
