import { Suspense } from 'react';
import Box from '@mui/material/Box';
import Link from '@mui/material/Link';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import { CONTRACTS_VERSION, FACILITY_NAME } from '@sanitarium/contracts';
import { ClientStateBootstrap } from '@/components/ClientStateBootstrap';
import { HeartbeatTrace } from '@/components/HeartbeatTrace';
import { PatientQueryEcho } from '@/components/PatientQueryEcho';
import { StoredVisitNotice } from '@/components/StoredVisitNotice';

export default function HomePage() {
  return (
    <Box component="main" sx={{ maxWidth: 960, mx: 'auto', p: 3 }}>
      <Typography variant="h4" component="h1" gutterBottom>
        {FACILITY_NAME}
      </Typography>
      <Paper sx={{ p: 2, display: 'grid', gap: 1 }}>
        <Typography variant="body1">
          Contracts version {CONTRACTS_VERSION}. The facility is under construction.
        </Typography>
        <HeartbeatTrace />
        <Suspense
          fallback={
            <Typography variant="body2" data-testid="patient-query">
              Reading patient selection...
            </Typography>
          }
        >
          <PatientQueryEcho />
        </Suspense>
        <StoredVisitNotice />
        <ClientStateBootstrap />
        <Link href="/help/">Help and execution mode limits</Link>
      </Paper>
    </Box>
  );
}
