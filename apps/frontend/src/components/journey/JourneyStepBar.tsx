'use client';

import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { JOURNEY_STEP_COUNT, type JourneyStep, type JourneyView } from '@sanitarium/contracts';

// Journey_Step_Bar (design 4.3.9.1, Req 27.21, 27.22, 27.36). The current step comes from
// `deriveJourneyStep` in the Room; the Admissions ward shows the fixed step 1.

export const WARD_JOURNEY_TEXT = `Step 1 of ${JOURNEY_STEP_COUNT}: Admit`;

/** Step names of the list; step 3 depends on the seed (27.22). */
export function journeyStepLabels(primaryIsCrash: boolean): readonly string[] {
  return [
    'Admit',
    'Examine',
    primaryIsCrash ? 'Crash found' : 'Finding recorded',
    'Autopsy',
    'Treat',
    'Verify',
    'Recovered',
  ];
}

/** Hidden visually but kept for assistive technology. */
const visuallyHidden = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
} as const;

export type JourneyStepBarProps =
  | { readonly placement: 'room'; readonly journey: JourneyView; readonly primaryIsCrash: boolean }
  | { readonly placement: 'ward' };

export function JourneyStepBar(props: JourneyStepBarProps) {
  const ward = props.placement === 'ward';
  const current: JourneyStep = ward ? 1 : props.journey.step;
  const text = ward ? WARD_JOURNEY_TEXT : props.journey.text;
  // The ward has three seeds, so step 3 uses the neutral name there.
  const labels = journeyStepLabels(ward ? false : props.primaryIsCrash);
  return (
    <Box
      component="nav"
      aria-label="Journey"
      data-testid="journey-step-bar"
      sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'minmax(0, 1fr)' }}
    >
      <Typography
        variant="subtitle1"
        component="p"
        data-testid="journey-step-text"
        sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', m: 0 }}
      >
        {text}
      </Typography>
      <Box
        component="ol"
        sx={{
          display: 'grid',
          gridTemplateColumns: `repeat(${JOURNEY_STEP_COUNT}, minmax(0, 1fr))`,
          gap: 0.5,
          listStyle: 'none',
          m: 0,
          p: 0,
        }}
      >
        {labels.map((label, index) => {
          const step = index + 1;
          const active = step === current;
          return (
            <Box
              component="li"
              key={step}
              aria-current={active ? 'step' : undefined}
              data-testid="journey-step"
              sx={{
                display: 'grid',
                justifyItems: 'center',
                gap: 0.5,
                minWidth: 0,
                textAlign: 'center',
              }}
            >
              <Box
                aria-hidden="true"
                sx={{
                  width: active ? 14 : 10,
                  height: active ? 14 : 10,
                  borderRadius: '50%',
                  border: '2px solid',
                  borderColor: 'text.primary',
                  bgcolor: active ? 'text.primary' : 'transparent',
                }}
              />
              <Typography
                variant="caption"
                component="span"
                sx={{
                  fontWeight: active ? 700 : 400,
                  overflowWrap: 'anywhere',
                  fontVariantNumeric: 'tabular-nums',
                  // Under 600 px: text line plus seven markers only (design 4.3.9.1).
                  '@media (max-width: 599.95px)': visuallyHidden,
                }}
              >
                {`${step}. ${label}`}
              </Typography>
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}
