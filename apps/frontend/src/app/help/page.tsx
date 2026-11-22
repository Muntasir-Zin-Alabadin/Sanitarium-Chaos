import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import Box from '@mui/material/Box';
import Link from '@mui/material/Link';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import { FACILITY_NAME, labelForExecutionMode } from '@sanitarium/contracts';
import { signPlateSx } from '@/theme/sign-plate';

export const metadata: Metadata = {
  title: `Help | ${FACILITY_NAME}`,
};

const DEMO_LAB_MODE_LABEL = labelForExecutionMode('DIRECT_SERVICE_INVOCATION');

/** One help section: a casing card with an h2 heading (text never sits on the room). */
function Section({
  title,
  testId,
  children,
}: {
  title: string;
  testId: string;
  children: ReactNode;
}) {
  return (
    <Paper component="section" data-testid={testId} sx={{ p: 2, display: 'grid', gap: 1 }}>
      <Typography variant="h6" component="h2">
        {title}
      </Typography>
      {children}
    </Paper>
  );
}

// Help page (task 5.7): Execution_Mode limitation (Req 12.11, 37.6), treatment and Verify
// Cure scope (Req 17.5, 18.8), data handling (Req 16.6, deterministic fallback wording; the
// Gemini wording is added with Phase 4, task 4.11), display rhythms and room conditions
// (Req 29.17) and monitor sound (Req 27.30). Phrasing follows steering product.md (no
// banned word in any Frontend string).
export default function HelpPage() {
  return (
    <Box
      component="main"
      sx={{ maxWidth: 960, mx: 'auto', p: { xs: 2, sm: 3 }, display: 'grid', gap: 2 }}
    >
      <Paper sx={{ p: 2, display: 'grid', gap: 1 }}>
        <Typography variant="h4" component="h1" sx={signPlateSx}>
          Help
        </Typography>
        <Typography variant="body1">
          {FACILITY_NAME} examines three synthetic Demo_Lab Patients, records what happened, and
          walks through Autopsy, a simulated treatment and Verify Cure.
        </Typography>
        <Link href="/">Back to the facility</Link>
      </Paper>

      <Section title={`Execution mode: ${DEMO_LAB_MODE_LABEL}`} testId="help-execution-mode">
        <Typography variant="body1" data-testid="execution-mode-limitation">
          Demo_Lab examinations run as direct service invocation inside the Backend process. In this
          mode the HTTP server, routing, DTO validation pipes, guards, interceptors, exception
          filters, TLS and the Render platform are not exercised.
        </Typography>
        <Typography variant="body1">
          Every Demo_Lab result is a controlled in-process simulation. No network request is sent to
          a Patient. Each result shows the execution mode that was recorded for it; a result without
          a known recorded mode is labeled {labelForExecutionMode(undefined)}.
        </Typography>
      </Section>

      <Section title="Treatment and Verify Cure" testId="help-treatment">
        <Typography variant="body1">
          Apply Treatment is a simulated patch inside the controlled Demo_Lab; no developer source
          file is edited. Each treatment resolves one named weakness of its Patient. Other findings
          stay as recorded and are marked NOT COVERED BY THIS TREATMENT.
        </Typography>
        <Typography variant="body1" data-testid="help-verify-scope">
          Verify Cure replays the stored payload of the primary finding and the valid baseline. A
          passing Verify Cure covers only the tested payload. It does not show that the endpoint is
          free of other weaknesses.
        </Typography>
      </Section>

      <Section title="Data handling" testId="help-data-handling">
        <Typography variant="body1">
          All Demo_Lab Patients, payloads, responses and stack traces are synthetic.
        </Typography>
        <Typography variant="body1">
          In this build every test set and Autopsy report is produced by the rule-based generator
          inside the Backend and is labeled DETERMINISTIC FALLBACK. No Examination data is sent to
          an AI provider.
        </Typography>
        <Typography variant="body1">
          Your session token stays in this browser and travels only in a request header. The Backend
          stores only a hash of it. Reset returns a Patient to its untreated state and keeps the
          recorded history.
        </Typography>
      </Section>

      <Section title="Monitors and room conditions" testId="help-display">
        <Typography variant="body1">
          The EKG monitors, rhythms and room conditions are derived from recorded results only. The
          rhythm is a display rhythm for the recorded state: 60 per minute when no anomaly was
          recorded or a cure was verified, 110 per minute and irregular after anomalies, flat with
          NO PULSE after a flatline, and LEADS NOT CONNECTED before any telemetry. Rate numerals are
          tagged atmosphere; they are not measured vital signs.
        </Typography>
        <Typography variant="body1">
          Room condition follows the latest finished Examination: STERILE before any anomaly,
          DIMMING after anomalies, DARK after a flatline, and STAINED once a cure is verified. The
          Admissions ward shows the most decayed room.
        </Typography>
      </Section>

      <Section title="Monitor sound" testId="help-sound">
        <Typography variant="body1">
          Monitor sound is on by default and plays only after your first click, tap or key press.
          Every sound has a text equivalent on screen.
        </Typography>
        <Typography variant="body1" data-testid="help-sound-off">
          To turn sound off, press the MONITOR SOUND key in the header at the top of the facility
          page. The lamp on the key reads OFF, and the choice is remembered in this browser.
        </Typography>
      </Section>
    </Box>
  );
}
