import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { AppRouterCacheProvider } from '@mui/material-nextjs/v16-appRouter';
import { FACILITY_NAME } from '@sanitarium/contracts';
import { Providers } from './providers';
import './globals.css';

export const metadata: Metadata = {
  title: FACILITY_NAME,
  description:
    'AI-assisted API resilience testing and forensic remediation in a fictional haunted facility.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AppRouterCacheProvider options={{ key: 'mui' }}>
          <Providers>{children}</Providers>
        </AppRouterCacheProvider>
      </body>
    </html>
  );
}
