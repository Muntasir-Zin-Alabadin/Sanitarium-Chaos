'use client';

import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import type { JourneyAction, JourneyView } from '@sanitarium/contracts';
import { ResetControl } from '@/components/care/ResetControl';
import { Reveal } from '@/components/motion/Reveal';
import { EXAMINATION_IN_PROGRESS, PRIMARY_KEY_LABEL } from '@/lib/journey/summaries';
import type { TreatmentOpEntry } from '@/state/store';

// StepActionPanel (design 4.3.9.2, Req 27.23, 27.34, 27.37): one primary key for
// `JourneyView.action` plus one summary sentence. Every other control is a secondary key.
// The primary key carries `data-key="primary"`; the maroon key color arrives with the
// Stage_Color_Sets (task 5.22).

export interface StepActionPanelProps {
  readonly journey: JourneyView;
  readonly summary: string;
  readonly patientLabel: string;
  readonly op: TreatmentOpEntry;
  /** Runs the primary action other than RESET_PATIENT (which goes through the dialog). */
  onAction(action: Exclude<JourneyAction, 'RESET_PATIENT'>): void;
  /** Confirmed through the ResetControl dialog. */
  onReset(): void;
  /** The secondary new Examination key on step 7. */
  onNewExamination(): void;
}

export function StepActionPanel(props: StepActionPanelProps) {
  const { journey, summary, patientLabel, op } = props;
  const inactive = journey.actionDisabled;
  const action = journey.action;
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
        onClick={() => {
          if (!inactive) props.onAction(action);
        }}
      >
        {PRIMARY_KEY_LABEL[action]}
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
      </Reveal>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
        {primary}
        {inactive ? (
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
        ) : (
          <ResetControl
            patientLabel={patientLabel}
            op={op}
            onConfirm={props.onReset}
            keyRole="secondary"
          />
        )}
      </Box>
    </Box>
  );
}
