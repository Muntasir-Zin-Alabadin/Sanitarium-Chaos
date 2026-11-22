'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import {
  limitNoticeText,
  pollNoticeText,
  resendNoticeText,
  type LimitNotice,
  type NoticeText,
  type ResendNotice,
} from '@/lib/examination/notices';
import type { PollState } from '@/lib/examination/polling';
import { CrtGlass } from '@/components/surfaces/Surfaces';

// Themed notices of the Examination panel (Req 7.11, 29.7 to 29.9, 38.2, 38.4). Static
// text only: no countdown and no animation (nothing changes faster than 1 Hz).

/**
 * True once the clock passed `atMs`. Starts false (also in static rendering) and flips
 * from a timer, so a retry control is never enabled before Retry-After.
 */
export function useTimeReached(atMs: number | null): boolean {
  const [reached, setReached] = useState<number | null>(null);
  useEffect(() => {
    if (atMs === null) return undefined;
    const timer = setTimeout(() => setReached(atMs), Math.max(0, atMs - Date.now()));
    return () => clearTimeout(timer);
  }, [atMs]);
  return atMs === null || reached === atMs;
}

type Tone = 'warning' | 'error' | 'info';

function NoticeBox({
  text,
  tone,
  testId,
  children,
}: {
  text: NoticeText;
  tone: Tone;
  testId: string;
  children?: ReactNode;
}) {
  // An inset CRT notice: the role colors are declared only on `crtGlass` (design 4.3.6).
  const color =
    tone === 'error' ? 'error.main' : tone === 'warning' ? 'warning.main' : 'text.primary';
  return (
    <CrtGlass
      data-testid={testId}
      sx={{
        p: 1.5,
        display: 'grid',
        gap: 0.5,
        gridTemplateColumns: 'minmax(0, 1fr)',
      }}
    >
      <Typography variant="subtitle1" component="p" color={color} sx={{ fontWeight: 700 }}>
        {text.title}
      </Typography>
      {text.lines.map((line) => (
        <Typography key={line} variant="body2">
          {line}
        </Typography>
      ))}
      {children}
    </CrtGlass>
  );
}

/** Capacity (503), execution quota or request-rate (429) rejection, with a gated retry. */
export function LimitNoticeView({
  notice,
  onRetry,
  formatTime,
}: {
  notice: LimitNotice;
  onRetry(): void;
  formatTime?: (iso: string) => string;
}) {
  const available = useTimeReached(notice.retryAtMs);
  return (
    <NoticeBox text={limitNoticeText(notice, formatTime)} tone="warning" testId="limit-notice">
      <Box>
        <Button
          variant="outlined"
          onClick={onRetry}
          disabled={!available}
          data-testid="limit-retry"
        >
          {available ? 'Retry Examination' : 'Retry Examination (waiting)'}
        </Button>
      </Box>
    </NoticeBox>
  );
}

/** The lost request is re-sent with the same clientRequestId. */
export function ResendNoticeView({ resend }: { resend: ResendNotice }) {
  return (
    <NoticeBox
      text={{ title: 'CONNECTION LOST', lines: [resendNoticeText(resend)] }}
      tone="warning"
      testId="resend-notice"
    />
  );
}

/** Status checks of a RUNNING Examination, their slowdown, or why they stopped. */
export function PollNoticeView({ state }: { state: PollState }) {
  const text = pollNoticeText(state);
  if (text === null) return null;
  const tone: Tone = state.phase === 'STOPPED' || state.slowdown !== null ? 'warning' : 'info';
  return <NoticeBox text={text} tone={tone} testId="poll-notice" />;
}
