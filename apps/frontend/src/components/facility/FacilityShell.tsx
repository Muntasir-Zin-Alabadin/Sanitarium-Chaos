'use client';

import { useEffect, useMemo } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Link from '@mui/material/Link';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import { FACILITY_NAME, labelForExecutionMode, type PatientView } from '@sanitarium/contracts';
import { DecayScope } from '@/components/decay/DecayScope';
import { CasingDecor, casingDecorSx } from '@/components/decay/decorations/SurfaceDecor';
import { PatientStamp } from '@/components/decay/Stamp';
import { ToeTag } from '@/components/decay/ToeTag';
import { BedsideEkg } from '@/components/ekg/BedsideEkg';
import { JourneyStepBar } from '@/components/journey/JourneyStepBar';
import { FieldKitCallout } from '@/components/fieldkit/FieldKit';
import { PatientWorkspace } from '@/components/patient/PatientWorkspace';
import { ChartPaper } from '@/components/surfaces/Surfaces';
import { CONTENT_MAX_PX, CONTENT_PAD_PX } from '@/components/watcher/Watcher';
import { signPlateSx } from '@/theme/sign-plate';
import { getAppApiClient } from '@/lib/api/app-client';
import { primaryFinding } from '@/lib/care/view-model';
import { wardDecayStage } from '@/lib/decay/stage-announcement';
import { cardEkgReading } from '@/lib/ekg/card-reading';
import { browserDeps } from '@/state/browser-deps';
import { loadFindingDetail } from '@/state/care-actions';
import { admitPatient, loadLatestExamination } from '@/state/examination-actions';
import { appStore, useAppStore } from '@/state/store';

// Every P0 Demo_Lab result is recorded with this mode; the legend uses the label map only.
const DEMO_LAB_MODE_LABEL = labelForExecutionMode('DIRECT_SERVICE_INVOCATION');

/** Rows of a Patient card: header band, title, route, mini EKG, treatment chip, key. */
const CARD_ROWS = 6;

function PatientCard({
  patient,
  admitted,
  onAdmit,
}: {
  patient: PatientView;
  admitted: boolean;
  onAdmit(): void;
}) {
  const treated = patient.treatment.state === 'TREATED';
  const view = useAppStore((s) => s.examination.byPatient[patient.id]?.view ?? null);
  const careByFinding = useAppStore((s) => s.care.byFinding);
  const reading = useMemo(
    () => cardEkgReading(patient, view, careByFinding),
    [patient, view, careByFinding],
  );
  const latestId = patient.latestExaminationId;
  const primaryId = primaryFinding(view)?.id ?? null;

  // The mini EKG needs the recorded telemetry of every Patient, not only the admitted one.
  // Both loads are deduplicated in the store, so the workspace can trigger them too.
  useEffect(() => {
    if (latestId === undefined) return;
    void loadLatestExamination(appStore, getAppApiClient(), patient.id, browserDeps);
  }, [patient.id, latestId]);
  useEffect(() => {
    if (primaryId === null) return;
    void loadFindingDetail(appStore, getAppApiClient(), primaryId, browserDeps);
  }, [primaryId]);

  return (
    // Clipboard chart: off-white chart paper with dark ink (design 4.3.6).
    <ChartPaper
      component="article"
      data-testid="patient-card"
      data-patient-id={patient.id}
      sx={{
        p: 2,
        position: 'relative',
        display: 'grid',
        // The card's rows follow the ward grid's rows (subgrid), so the header band, title,
        // route, EKG, chip and key line up across the three cards and the cards are equal.
        gridRow: `span ${CARD_ROWS}`,
        gridTemplateRows: 'subgrid',
        rowGap: 1,
        minWidth: 0,
      }}
    >
      {/* Toe tag: hangs off the card's right edge into the gutter, out of the flow. */}
      <ToeTag ekgState={reading?.state ?? null} />
      {/* Chart header band: same fixed height on every card, the stamp only while FLATLINE. */}
      <Box
        data-testid="card-header-band"
        sx={{ height: 32, display: 'flex', alignItems: 'center' }}
      >
        <PatientStamp ekgState={reading?.state ?? null} />
      </Box>
      <Typography variant="h6" component="h3">
        {patient.label}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
        {patient.method} {patient.route}
      </Typography>
      <BedsideEkg reading={reading} patientLabel={patient.label} variant="mini" />
      <Box>
        <Chip
          size="small"
          variant="outlined"
          color={treated ? 'success' : 'warning'}
          label={`Treatment state: ${patient.treatment.state}`}
        />
      </Box>
      <Box>
        {/* Step-1 action of the ward: one maroon key per card (design 4.3.9.2). */}
        <Button
          variant="contained"
          color="primary"
          data-key="primary"
          data-testid="open-room"
          aria-pressed={admitted}
          onClick={onAdmit}
        >
          {admitted ? 'ROOM OPEN' : 'OPEN ROOM'}
        </Button>
      </Box>
    </ChartPaper>
  );
}

/**
 * Minimal facility UI (design 4.3.3), mounted only when the Session is ACTIVE. Admission
 * is client state only: it selects one of the three seeded Patients and mirrors it to
 * `?patient=` (Req 6.1) and records activity with `POST /patients/:id/admit` (Req 3.5).
 * The admitted Patient's workspace is shown below the cards.
 */
export function FacilityShell() {
  const view = useAppStore((s) => s.session.view);
  const patients = useAppStore((s) => s.patients);
  const selectedId = useAppStore((s) => s.selection.patientId);
  const selected = selectedId === null ? undefined : patients.byId[selectedId];
  const byPatient = useAppStore((s) => s.examination.byPatient);
  const careByFinding = useAppStore((s) => s.care.byFinding);
  // Ward stage: the most decayed Patient stage (Req 27.10), from the same readings as the
  // Patient cards' mini EKGs.
  const ward = useMemo(() => {
    const readings = patients.ids.map((id) => {
      const patient = patients.byId[id];
      if (patient === undefined) return null;
      return cardEkgReading(patient, byPatient[id]?.view ?? null, careByFinding);
    });
    return wardDecayStage(readings);
  }, [patients, byPatient, careByFinding]);

  return (
    <Box
      component="div"
      data-testid="facility-shell"
      sx={{
        maxWidth: CONTENT_MAX_PX,
        mx: 'auto',
        p: { xs: 2, sm: `${CONTENT_PAD_PX}px` },
        display: 'grid',
        gap: 2,
      }}
    >
      <Paper sx={{ p: 2, display: 'grid', gap: 0.5, gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <Typography variant="h4" component="h1" sx={signPlateSx}>
          {FACILITY_NAME}
        </Typography>
        {view === null ? null : (
          <Typography variant="body2" color="text.secondary" data-testid="session-expiry">
            Session expires {new Date(view.expiresAt).toLocaleString()}
          </Typography>
        )}
        <Typography variant="body2" color="text.secondary" data-testid="execution-mode-legend">
          Demo_Lab results are labeled {DEMO_LAB_MODE_LABEL}.{' '}
          <Link href="/help/">Help and execution mode limits</Link>
        </Typography>
        {/* Session notices are listed in the Status_Area (design 4.3.9.4). */}
      </Paper>

      <DecayScope
        scope="ward"
        stage={ward.stage}
        viewKey="ward"
        isView={selected === undefined}
        settled={ward.settled}
        data-testid="ward-scope"
      >
        {/* The ward casing: no text sits on the room surface (design 4.3.6). */}
        <Paper
          component="section"
          aria-labelledby="admissions-heading"
          sx={{
            p: 2,
            ...casingDecorSx,
            display: 'grid',
            gap: 1.5,
            gridTemplateColumns: 'minmax(0, 1fr)',
          }}
        >
          <CasingDecor />
          <Typography variant="h5" component="h2" id="admissions-heading" sx={signPlateSx}>
            Admissions
          </Typography>
          {/* One Journey landmark per page: the open Room shows its own step bar. */}
          {selected === undefined ? <JourneyStepBar placement="ward" /> : null}
          <Box
            data-testid="admissions-cards"
            sx={{
              display: 'grid',
              gap: 2,
              gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(3, minmax(0, 1fr))' },
              gridAutoRows: 'auto',
            }}
          >
            {patients.ids.map((id) => {
              const patient = patients.byId[id];
              if (patient === undefined) return null;
              return (
                <PatientCard
                  key={id}
                  patient={patient}
                  admitted={id === selectedId}
                  onAdmit={() => void admitPatient(appStore, getAppApiClient(), id, browserDeps)}
                />
              );
            })}
          </Box>
          <FieldKitCallout />
          <Typography variant="body1" data-testid="admitted-patient">
            {selected === undefined ? 'No patient admitted' : `Admitted patient: ${selected.label}`}
          </Typography>
        </Paper>
      </DecayScope>

      {selected === undefined ? null : <PatientWorkspace key={selected.id} patient={selected} />}
    </Box>
  );
}
