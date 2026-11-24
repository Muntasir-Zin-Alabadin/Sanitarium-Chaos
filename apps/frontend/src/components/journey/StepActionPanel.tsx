'use client';

import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import type { JourneyAction, JourneyView } from '@sanitarium/contracts';
import { ResetControl } from '@/components/care/ResetControl';
import { Reveal } from '@/components/motion/Reveal';
import {
  BUSY_KEY_LABEL,
  EXAMINATION_IN_PROGRESS,
  PRIMARY_KEY_LABEL,
} from '@/lib/journey/summaries';
import type { TreatmentOpEntry } from '@/state/store';

// StepActionPanel (design 4.3.9.2, Req 27.23, 27.34, 27.37): one primary key for
// `JourneyView.action` plus one summary sentence and a "Next:" line that says what the key
// does. Every other control is a secondary key; on steps 1 to 6 the secondary Reset Patient
// key sits at the end of the Room (PatientWorkspace).
// The primary key carries `data-key="primary"`; the maroon key color arrives with the
// Stage_Color_Sets (task 5.22).

export interface StepActionPanelProps {
  readonly journey: JourneyView;
  readonly summary: string;
  /** What the primary key does next ("Next: PERFORM AUTOPSY to ..."). */
  readonly next: string;
  /** The primary key's own request runs: busy label and `aria-busy`, still focusable. */
  readonly busy?: boolean;
  readonly patientLabel: string;
  readonly op: TreatmentOpEntry;
  /** Runs the primary action other than RESET_PATIENT (which goes through the dialog). */
  onAction(action: Exclude<JourneyAction, 'RESET_PATIENT'>): void;
  /** Confirmed through the ResetControl dialog (the primary key on step 7). */
  onReset(): void;
  /** The secondary new Examination key on step 7. */
  onNewExamination(): void;
}

export function StepActionPanel(props: StepActionPanelProps) {
  const { journey, summary, patientLabel, op } = props;
  const action = journey.action;
  const busy = props.busy === true && action !== 'RESET_PATIENT';
  const inactive = journey.actionDisabled || busy;
  const primary =
    action === 'RESET_PATIENT' ? (
      <ResetControl
        patientLabel={patientLabel}
        op={op}
        onConfirm={props.onReset}
        keyRole="primary"
        inactive={inactive}
      />
    ) : (
      <Button
        variant="contained"
        color="primary"
        data-key="primary"
        data-testid="step-primary-key"
        aria-disabled={inactive ? 'true' : undefined}
        aria-busy={busy ? 'true' : undefined}
        onClick={() => {
          if (!inactive) props.onAction(action);
        }}
      >
        {busy ? BUSY_KEY_LABEL[action] : PRIMARY_KEY_LABEL[action]}
      </Button>
    );
  return (
    <Box
      component="section"
      aria-label="Next step"
      data-testid="step-action-panel"
      sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'minmax(0, 1fr)' }}
    >
      {/* Step transition: only the sentence fades in, the keys keep their focus. */}
      <Reveal revealKey={journey.step}>
        <Typography
          variant="body1"
          data-testid="step-summary"
          sx={{ fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}
        >
          {summary}
        </Typography>
        <Typography
          variant="body1"
          data-testid="step-next"
          sx={{ fontWeight: 700, overflowWrap: 'anywhere' }}
        >
          {props.next}
        </Typography>
      </Reveal>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
        {primary}
        {journey.actionDisabled ? (
          <Typography variant="body2" component="span" data-testid="step-in-progress">
            {EXAMINATION_IN_PROGRESS}
          </Typography>
        ) : null}
        {journey.step === 7 ? (
          <Button
            variant="outlined"
            color="inherit"
            data-key="secondary"
            data-testid="step-new-examination"
            aria-disabled={inactive ? 'true' : undefined}
            onClick={() => {
              if (!inactive) props.onNewExamination();
            }}
          >
            {PRIMARY_KEY_LABEL.NEW_EXAMINATION}
          </Button>
        ) : null}
      </Box>
    </Box>
  );
}
