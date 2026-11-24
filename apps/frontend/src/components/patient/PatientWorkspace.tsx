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
import { AutopsyPanel, autopsyHeadingId } from '@/components/care/AutopsyPanel';
import { ResetControl } from '@/components/care/ResetControl';
import { DecayScope } from '@/components/decay/DecayScope';
import { MorgueDrawerFrame } from '@/components/decay/MorgueDrawerFrame';
import { CasingDecor, casingDecorSx } from '@/components/decay/decorations/SurfaceDecor';
import { PatientStamp } from '@/components/decay/Stamp';
import { StageSignPlate } from '@/components/decay/StageSignPlate';
import { ChartPaper } from '@/components/surfaces/Surfaces';
import { BedsideEkg } from '@/components/ekg/BedsideEkg';
import { useRoomSound } from '@/components/sound/SoundProvider';
import { TREATMENT_HEADING_ID, TreatmentControls } from '@/components/care/TreatmentControls';
import { VERIFY_HEADING_ID, VerifyCurePanel } from '@/components/care/VerifyCurePanel';
import { Watcher } from '@/components/watcher/Watcher';
import { ForensicWhispers } from '@/components/whispers/ForensicWhispers';
import { Reveal } from '@/components/motion/Reveal';
import { useInView } from '@/lib/use-in-view';
import { ExaminationPanel } from '@/components/examination/ExaminationPanel';
import { RESULTS_HEADING_ID, ResultsOverview } from '@/components/examination/ResultsOverview';
import { TelemetryStatusLine } from '@/components/examination/TelemetryStatusLine';
import { JourneyStepBar } from '@/components/journey/JourneyStepBar';
import { StepActionPanel } from '@/components/journey/StepActionPanel';
import { getAppApiClient } from '@/lib/api/app-client';
import { signPlateSx } from '@/theme/sign-plate';
import { primaryFinding } from '@/lib/care/view-model';
import { telemetryReading } from '@/lib/examination/view-model';
import { buildJourneyInput, latestTerminalView } from '@/lib/journey/journey-input';
import {
  TREATMENT_LOCKED_HINT,
  VERIFY_LOCKED_HINT,
  journeySummary,
  nextStepText,
} from '@/lib/journey/summaries';
import { useRevealSection } from '@/lib/use-reveal-section';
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
  // Findings whose inline Autopsy drawer is open (under their chart or card).
  const [openAutopsyIds, setOpenAutopsyIds] = useState<ReadonlySet<string>>(() => new Set());
  // The Watcher closes its eye while the primary Autopsy drawer is on screen (decorative).
  const [primaryDrawerRef, autopsyOpen] = useInView<HTMLDivElement>();
  const reveal = useRevealSection();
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
  const findingById = useMemo(
    () => new Map((terminalView?.findings ?? []).map((f) => [f.id, f])),
    [terminalView],
  );
  const primaryCare =
    primaryId === null ? EMPTY_FINDING_CARE : (careByFinding[primaryId] ?? EMPTY_FINDING_CARE);
  const autopsyOf = (findingId: string) =>
    careByFinding[findingId]?.autopsy ?? findingById.get(findingId)?.autopsy ?? null;

  const client = () => getAppApiClient();
  const begin = () => beginExamination(appStore, client(), patient.id, browserDeps);
  const continueFrom = (examinationId: string) =>
    continueExamination(appStore, client(), patient.id, examinationId, browserDeps);

  const reset = () => void resetPatient(appStore, client(), patient.id, browserDeps);

  const performAutopsy = (findingId: string) => {
    setOpenAutopsyIds((open) => (open.has(findingId) ? open : new Set(open).add(findingId)));
    return requestAutopsy(appStore, client(), findingId, browserDeps);
  };
  // A finding's own Autopsy key: perform the Autopsy (the drawer opens under the card at
  // once and shows the progress), or open or close the drawer of the recorded report.
  const onAutopsyKey = (findingId: string) => {
    if (careByFinding[findingId]?.pending === 'autopsy') return;
    if (autopsyOf(findingId) === null) {
      void performAutopsy(findingId);
      return;
    }
    setOpenAutopsyIds((open) => {
      const next = new Set(open);
      if (!next.delete(findingId)) next.add(findingId);
      return next;
    });
  };

  // The step panel's primary key: run the action, then show its result where the user is.
  const onAction = (action: Exclude<JourneyAction, 'RESET_PATIENT'>) => {
    switch (action) {
      case 'START_EXAMINATION':
      case 'NEW_EXAMINATION':
        void begin().then(() => reveal(RESULTS_HEADING_ID));
        return;
      case 'CONTINUE_EXAMINATION':
        if (terminalView === null) return;
        void continueFrom(terminalView.id).then(() => reveal(RESULTS_HEADING_ID));
        return;
      case 'AUTOPSY': {
        if (primary === null) return;
        const id = primary.id;
        void performAutopsy(id).then(() => reveal(autopsyHeadingId(id)));
        return;
      }
      case 'APPLY_TREATMENT':
        void applyTreatment(appStore, client(), patient.id, browserDeps).then(() =>
          reveal(TREATMENT_HEADING_ID),
        );
        return;
      case 'VERIFY_CURE':
        if (primary === null) return;
        void verifyCure(appStore, client(), patient.id, primary.id, browserDeps).then(() =>
          reveal(VERIFY_HEADING_ID),
        );
        return;
    }
  };

  const stepBusy = ((): boolean => {
    switch (journey.action) {
      case 'START_EXAMINATION':
      case 'NEW_EXAMINATION':
      case 'CONTINUE_EXAMINATION':
        return running;
      case 'AUTOPSY':
        return primaryCare.pending === 'autopsy';
      case 'APPLY_TREATMENT':
        return op.pending === 'apply';
      case 'VERIFY_CURE':
        return primaryCare.pending === 'verify';
      case 'RESET_PATIENT':
        return false;
    }
  })();

  /** The morgue drawer of one finding, directly under its chart or card. */
  const renderAutopsy = (findingId: string) => {
    const finding = findingById.get(findingId);
    if (finding === undefined || finding.failureClass === 'VALID_REJECTION') return null;
    const panel = (
      <Reveal>
        <MorgueDrawerFrame>
          <AutopsyPanel
            finding={finding}
            testName={testNameById.get(finding.testCaseId) ?? 'Test'}
            entry={careByFinding[findingId] ?? EMPTY_FINDING_CARE}
            autopsy={autopsyOf(findingId)}
          />
        </MorgueDrawerFrame>
      </Reveal>
    );
    // The Watcher closes its eye while the primary Autopsy is on screen (decorative).
    return findingId === primaryId ? (
      <Box ref={primaryDrawerRef} sx={{ minWidth: 0 }}>
        {panel}
      </Box>
    ) : (
      panel
    );
  };

  // Treatment and Verify Cure, from the step where they apply (and while their recorded
  // state or history exists); earlier steps show a one-line locked hint.
  const showTreatment = journey.step >= 4 || patient.treatment.state === 'TREATED';
  const showVerify =
    journey.step >= 5 || primaryCare.verifications.length > 0 || primaryCare.notCovered !== null;
  const careSections =
    primary === null ? null : (
      <Box sx={{ display: 'grid', gap: 1.5, minWidth: 0 }}>
        {showTreatment ? (
          <TreatmentControls
            treatment={patient.treatment}
            op={op}
            onApply={() => void applyTreatment(appStore, client(), patient.id, browserDeps)}
            showApplyKey={false}
          />
        ) : (
          <Typography variant="body2" data-testid="treatment-locked">
            {TREATMENT_LOCKED_HINT}
          </Typography>
        )}
        {showVerify ? (
          <VerifyCurePanel
            finding={primary}
            entry={primaryCare}
            currentResetEpoch={patient.treatment.resetEpoch}
            testNameById={testNameById}
            onVerify={() =>
              void verifyCure(appStore, client(), patient.id, primary.id, browserDeps)
            }
            showVerifyKey={false}
          />
        ) : (
          <Typography variant="body2" data-testid="verify-locked">
            {VERIFY_LOCKED_HINT}
          </Typography>
        )}
      </Box>
    );

  return (
    <DecayScope
      component="section"
      aria-labelledby="workspace-heading"
      data-testid="patient-workspace"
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
      signPlate={false}
    >
      {/* Out of the content flow: fixed in the right gutter or in the sticky header. */}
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
            next={nextStepText(journey.action, primary?.failureClass ?? null)}
            busy={stepBusy}
            patientLabel={patient.label}
            op={op}
            onAction={onAction}
            onReset={reset}
            onNewExamination={() => void begin().then(() => reveal(RESULTS_HEADING_ID))}
          />
        </Paper>
        <Paper sx={{ ...casingSx, gap: 0.5 }} data-testid="bedside">
          <CasingDecor />
          {/* Bedside: the room condition sits with the EKG it is derived from. */}
          <StageSignPlate
            scope="room"
            stage={deriveDecayStage(reading)}
            reset={reading.note === 'RESET'}
          />
          {/* The night nurse's log is a margin note beside the Patient chart and EKG on
              wide screens, and sits under the EKG on narrow ones. */}
          <Box
            data-testid="bedside-chart-area"
            sx={{
              display: 'grid',
              gap: 1,
              minWidth: 0,
              gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(0, 1fr) minmax(0, 300px)' },
              gridTemplateAreas: { xs: '"chart" "ekg" "log"', md: '"chart log" "ekg log"' },
              gridTemplateRows: { md: 'auto 1fr' },
            }}
          >
            {/* Patient chart: the stamp sits in its header band only while FLATLINE. */}
            <ChartPaper
              data-testid="patient-chart"
              sx={{
                gridArea: 'chart',
                p: 1.5,
                display: 'grid',
                gap: 0.5,
                gridTemplateColumns: 'minmax(0, 1fr)',
                alignSelf: 'start',
              }}
            >
              <PatientStamp ekgState={reading.state} />
              <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                {patient.method} {patient.route} (synthetic Demo_Lab patient)
              </Typography>
              <Typography
                variant="body2"
                color="text.secondary"
                data-testid="patient-treatment-state"
              >
                Treatment state: {patient.treatment.state} (version {patient.treatment.version},
                reset epoch {patient.treatment.resetEpoch})
              </Typography>
            </ChartPaper>
            <Box sx={{ gridArea: 'ekg', minWidth: 0 }}>
              <BedsideEkg
                reading={reading}
                patientLabel={patient.label}
                variant="large"
                loopStart={loopStart}
              />
            </Box>
            <Box sx={{ gridArea: 'log', minWidth: 0, display: 'grid' }}>
              <ForensicWhispers
                findings={terminalView?.findings ?? NO_FINDINGS}
                testCases={terminalView?.testCases ?? NO_TEST_CASES}
                currentResetEpoch={patient.treatment.resetEpoch}
              />
            </Box>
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
                openAutopsyIds={openAutopsyIds}
                onAutopsyKey={onAutopsyKey}
                renderAutopsy={renderAutopsy}
                afterPrimary={careSections}
                treatableWeakness={patient.treatment.resolves}
                onContinue={(examinationId) => void continueFrom(examinationId)}
              />
            </Paper>
          </Reveal>
        )}
        {/* Step 7 offers Reset Patient as the primary key of the step panel instead. */}
        {journey.action === 'RESET_PATIENT' ? null : (
          <Paper sx={{ ...casingSx, gap: 1 }} data-testid="room-reset">
            <CasingDecor />
            <ResetControl
              patientLabel={patient.label}
              op={op}
              onConfirm={reset}
              keyRole="secondary"
            />
          </Paper>
        )}
      </Box>
    </DecayScope>
  );
}
