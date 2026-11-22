import type { Metadata } from 'next';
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

// Help stub: Execution_Mode limitation text (Req 37.6, design 3.5.1). Phrasing follows
// steering product.md (no word "real" in any Frontend string).
export default function HelpPage() {
  return (
    <Box component="main" sx={{ maxWidth: 960, mx: 'auto', p: { xs: 2, sm: 3 } }}>
      {/* Every text sits on the casing, never on the room surface (design 4.3.6). */}
      <Paper sx={{ p: 2, display: 'grid', gap: 1 }}>
        <Typography variant="h4" component="h1" sx={signPlateSx}>
          Help
        </Typography>
        <Typography variant="h6" component="h2">
          Execution mode: {DEMO_LAB_MODE_LABEL}
        </Typography>
        <Typography variant="body1" data-testid="execution-mode-limitation">
          Demo_Lab examinations run as direct service invocation inside the Backend process. In this
          mode the HTTP server, routing, DTO validation pipes, guards, interceptors, exception
          filters, TLS and the Render platform are not exercised.
        </Typography>
        <Typography variant="body1">
          All Demo_Lab Patients and their data are synthetic. Results show the execution mode that
          was recorded for them.
        </Typography>
        <Link href="/">Back to the facility</Link>
      </Paper>
    </Box>
  );
}
