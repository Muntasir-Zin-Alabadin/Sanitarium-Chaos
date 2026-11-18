import type { Metadata } from 'next';
import Box from '@mui/material/Box';
import Link from '@mui/material/Link';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import { FACILITY_NAME } from '@sanitarium/contracts';

export const metadata: Metadata = {
  title: `Help | ${FACILITY_NAME}`,
};

// Execution_Mode limitation text (Req 37.6, design 3.5.1).
export default function HelpPage() {
  return (
    <Box component="main" sx={{ maxWidth: 960, mx: 'auto', p: 3 }}>
      <Typography variant="h4" component="h1" gutterBottom>
        Help
      </Typography>
      <Paper sx={{ p: 2, display: 'grid', gap: 1 }}>
        <Typography variant="h6" component="h2">
          Execution mode: CONTROLLED IN-PROCESS SIMULATION
        </Typography>
        <Typography variant="body1" data-testid="execution-mode-limitation">
          Demo_Lab examinations run as direct service invocation inside the Backend process. In this
          mode the HTTP server, routing, DTO validation pipes, guards, interceptors, exception
          filters, TLS and the Render platform are not exercised.
        </Typography>
        <Link href="/">Back to the facility</Link>
      </Paper>
    </Box>
  );
}
