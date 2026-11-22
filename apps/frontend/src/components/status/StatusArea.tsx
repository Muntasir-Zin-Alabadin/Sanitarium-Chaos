'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { useTimeReached } from '@/components/examination/ExaminationNotices';
import { CrtGlass } from '@/components/surfaces/Surfaces';
import { getAppApiClient } from '@/lib/api/app-client';
import { createAnnouncer, type Announcer } from '@/lib/status/announcer';
import {
  SEVERITY_ICON,
  statusNotices,
  type StatusNotice,
  type StatusNoticeKind,
  type StatusSeverity,
} from '@/lib/status/status-notices';
import { liveMessageFor } from '@/state/awakening';
import { browserDeps } from '@/state/browser-deps';
import { beginExamination } from '@/state/examination-actions';
import { appStore, useAppStore } from '@/state/store';

// Status_Area (design 4.3.9.4, Req 27.27, 28.10): a strip that lists every active
// mandatory notice in full (severity text, icon, role color) and holds the page's only
// live region. The visible notices carry no live role; the hidden region below is fed by
// the one-at-a-time announcer.

/** Hidden visually but read by screen readers. */
const visuallyHidden = {
  border: 0,
  clip: 'rect(0 0 0 0)',
  height: '1px',
  margin: '-1px',
  overflow: 'hidden',
  padding: 0,
  position: 'absolute',
  whiteSpace: 'nowrap',
  width: '1px',
} as const;

const SEVERITY_COLOR: Readonly<Record<StatusSeverity, string>> = {
  NOTICE: 'text.primary',
  WARNING: 'warning.main',
  ERROR: 'error.main',
};

/** Existing test ids of the two session notices, kept for the export gate. */
const NOTICE_TEST_ID: Partial<Record<StatusNoticeKind, string>> = {
  SESSION_EXPIRED: 'session-expired-notice',
  STORAGE_FALLBACK: 'session-memory-notice',
};

/** Kinds that no store action announces itself; the Status_Area announces them once. */
const SELF_ANNOUNCED: ReadonlySet<StatusNoticeKind> = new Set([
  'SESSION_EXPIRED',
  'STORAGE_FALLBACK',
]);

function RetryKey({
  retry,
  onRetry,
}: {
  retry: NonNullable<StatusNotice['retry']>;
  onRetry(): void;
}) {
  const available = useTimeReached(retry.retryAtMs);
  return (
    <Button
      size="small"
      variant="outlined"
      color="inherit"
      data-key="secondary"
      data-testid="status-retry"
      disabled={!available}
      onClick={onRetry}
    >
      {available ? retry.label : `${retry.label} (waiting)`}
    </Button>
  );
}

export interface StatusAreaViewProps {
  notices: readonly StatusNotice[];
  /** Current text of the single polite live region. */
  liveMessage: string;
  onRetry?: () => void;
}

/** Presentational Status_Area; `StatusArea` connects it to the store. */
export function StatusAreaView({ notices, liveMessage, onRetry }: StatusAreaViewProps) {
  return (
    // An inset CRT strip under the sticky header: severity labels use the role colors,
    // which are declared only on `crtGlass` (design 4.3.6).
    <CrtGlass
      component="section"
      aria-label="Facility status"
      data-testid="status-area"
      sx={{
        borderRadius: 0,
        borderLeft: 0,
        borderRight: 0,
        borderTop: 0,
        borderBottomWidth: notices.length === 0 ? 0 : 3,
      }}
    >
      {notices.length === 0 ? null : (
        <Box
          component="ul"
          sx={{
            listStyle: 'none',
            m: 0,
            px: { xs: 2, sm: 3 },
            py: 1,
            display: 'grid',
            gap: 0.75,
            gridTemplateColumns: 'minmax(0, 1fr)',
          }}
        >
          {notices.map((notice) => (
            <Box
              component="li"
              key={notice.kind}
              data-testid={NOTICE_TEST_ID[notice.kind] ?? 'status-notice'}
              data-kind={notice.kind}
              sx={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 1,
                alignItems: 'baseline',
                minWidth: 0,
              }}
            >
              <Typography
                component="span"
                variant="body2"
                sx={{
                  color: SEVERITY_COLOR[notice.severity],
                  fontWeight: 700,
                  whiteSpace: 'nowrap',
                }}
              >
                <Box component="span" aria-hidden="true" sx={{ mr: 0.5 }}>
                  {SEVERITY_ICON[notice.severity]}
                </Box>
                {notice.severity}
              </Typography>
              <Typography
                component="span"
                variant="body2"
                sx={{
                  color: SEVERITY_COLOR[notice.severity],
                  overflowWrap: 'anywhere',
                  fontVariantNumeric: 'tabular-nums',
                  minWidth: 0,
                  flex: '1 1 16rem',
                }}
              >
                {notice.text}
              </Typography>
              {notice.retry === undefined || onRetry === undefined ? null : (
                <RetryKey retry={notice.retry} onRetry={onRetry} />
              )}
            </Box>
          ))}
        </Box>
      )}
      <Box aria-live="polite" aria-atomic="true" data-testid="live-region" sx={visuallyHidden}>
        {liveMessage}
      </Box>
    </CrtGlass>
  );
}

/** The Status_Area of the app; it exists in every gate state so the live region does too. */
export function StatusArea() {
  const status = useAppStore((s) => s.gate.status);
  const announcement = useAppStore((s) => s.announcement);
  const seq = useAppStore((s) => s.announcementSeq);
  const persistence = useAppStore((s) => s.session.persistence);
  const previousExpired = useAppStore((s) => s.session.previousExpired);
  const patientId = useAppStore((s) => s.selection.patientId);
  const examination = useAppStore((s) =>
    patientId === null ? null : (s.examination.byPatient[patientId] ?? null),
  );
  const treatmentOp = useAppStore((s) =>
    patientId === null ? null : (s.care.byPatient[patientId] ?? null),
  );
  const gateWaitMs = useAppStore((s) => s.gate.waitMs);
  const active = status === 'ACTIVE';
  const capacity = status === 'CAPACITY';

  const notices = useMemo(() => {
    if (active) return statusNotices({ persistence, previousExpired, examination, treatmentOp });
    // Awakening_Screen: the themed capacity notice of Session creation (Req 21.13).
    if (capacity) {
      return statusNotices({
        persistence: null,
        previousExpired: false,
        examination: null,
        treatmentOp: null,
        admissionCapacityWaitMs: gateWaitMs ?? 0,
      });
    }
    return [];
  }, [active, capacity, gateWaitMs, persistence, previousExpired, examination, treatmentOp]);

  const [current, setCurrent] = useState<string | null>(null);
  const announcer = useRef<Announcer | null>(null);
  useEffect(() => {
    const created = createAnnouncer(setCurrent);
    announcer.current = created;
    return () => {
      created.dispose();
      announcer.current = null;
    };
  }, []);
  useEffect(() => {
    if (seq === 0 || announcement === null) return;
    announcer.current?.push(announcement);
  }, [seq, announcement]);

  // Announce each new notice of a kind that no store action announces.
  const announced = useRef(new Map<StatusNoticeKind, string>());
  useEffect(() => {
    for (const notice of notices) {
      if (!SELF_ANNOUNCED.has(notice.kind)) continue;
      if (announced.current.get(notice.kind) === notice.text) continue;
      announced.current.set(notice.kind, notice.text);
      announcer.current?.push(notice.text);
    }
  }, [notices]);

  const liveMessage = active ? (current ?? liveMessageFor(status)) : liveMessageFor(status);
  return (
    <StatusAreaView
      notices={notices}
      liveMessage={liveMessage}
      onRetry={
        patientId === null
          ? undefined
          : () => void beginExamination(appStore, getAppApiClient(), patientId, browserDeps)
      }
    />
  );
}
