'use client';

import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import {
  FALLBACK_REASON_TEXT,
  generationSourceLabel,
  stageList,
  stoppedNotice,
} from '@/lib/examination/view-model';
import type { ExaminationEntry } from '@/state/store';
import {
  LimitNoticeView,
  PollNoticeView,
  ResendNoticeView,
  useTimeReached,
} from './ExaminationNotices';

/**
 * Examination panel (design 4.3.3): Begin Examination, recorded stages, the
 * generation source badge and the fallback reason category (Req 8.5, 9.8), plus the
 * interrupted and aborted notices with counts (Req 7.8).
 */
export function ExaminationPanel({
  entry,
  onBegin,
  onContinue,
}: {
  entry: ExaminationEntry;
  onBegin(): void;
  onContinue(examinationId: string): void;
}) {
  const { view, pending, error, poll, resend, limit } = entry;
  const polling = poll !== null && poll.state.phase !== 'STOPPED';
  const busy = pending || resend !== null || polling;
  // No retry before Retry-After (never a tight loop); the notice offers the retry.
  const retryReached = useTimeReached(limit?.retryAtMs ?? null);
  const stages = stageList(view, pending);
  const notice = view === null ? null : stoppedNotice(view);
  const generation = view?.generation;

  return (
    <Paper
      component="section"
      aria-labelledby="examination-heading"
      data-testid="examination-panel"
      sx={{ p: 2, display: 'grid', gap: 1.5, gridTemplateColumns: 'minmax(0, 1fr)' }}
    >
      <Typography variant="h6" component="h3" id="examination-heading">
        Examination
      </Typography>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
        <Button variant="contained" onClick={onBegin} disabled={busy || !retryReached}>
          {busy ? 'Examination in progress' : 'Begin Examination'}
        </Button>
        {view?.status === 'BASELINE_FAILED' && !busy ? (
          <Button variant="outlined" onClick={() => onContinue(view.id)}>
            Continue Examination
          </Button>
        ) : null}
      </Box>
      {pending ? (
        <Typography variant="body2" color="text.secondary">
          Baseline, test generation, execution and classification run in one request (up to 105 s).
        </Typography>
      ) : null}
      {error === null ? null : (
        <Typography variant="body2" color="warning.main" data-testid="examination-error">
          {error}
        </Typography>
      )}
      {resend === null ? null : <ResendNoticeView resend={resend} />}
      {limit === null ? null : <LimitNoticeView notice={limit} onRetry={onBegin} />}
      {poll === null ? null : <PollNoticeView state={poll.state} />}

      {view === null ? null : (
        <Typography variant="body2" data-testid="examination-status">
          Status: {view.status.replaceAll('_', ' ')}
        </Typography>
      )}
      {generation === undefined ? null : (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
          <Chip
            variant="outlined"
            color={generation.source === 'AI_GENERATED' ? 'primary' : 'default'}
            label={`Test source: ${generationSourceLabel(generation.source)}`}
            data-testid="generation-source"
            sx={{ height: 'auto', '& .MuiChip-label': { whiteSpace: 'normal' } }}
          />
          {generation.fallbackReason === undefined ? null : (
            <Typography variant="body2" color="text.secondary" data-testid="fallback-reason">
              Fallback reason: {FALLBACK_REASON_TEXT[generation.fallbackReason]}
            </Typography>
          )}
          {generation.discards.length === 0 ? null : (
            <Typography variant="body2" color="text.secondary">
              {generation.discards.length} AI items discarded
            </Typography>
          )}
        </Box>
      )}

      {notice === null ? null : (
        <Box
          data-testid="examination-stopped"
          sx={{
            border: 1,
            borderColor: 'error.main',
            borderRadius: 1,
            p: 1.5,
            display: 'grid',
            gap: 0.5,
          }}
        >
          <Typography variant="subtitle1" component="p" color="error.main" sx={{ fontWeight: 700 }}>
            {notice.title}
          </Typography>
          <Typography variant="body2">
            {notice.completed} completed, {notice.notExecuted} not executed.
          </Typography>
          <Typography variant="body2">{notice.reason}</Typography>
          <Typography variant="body2">{notice.kept}</Typography>
          <Box>
            <Button
              variant="outlined"
              onClick={onBegin}
              disabled={busy || !retryReached}
              data-testid="new-examination"
            >
              Start a new Examination
            </Button>
          </Box>
        </Box>
      )}
      {view?.status === 'BASELINE_FAILED' ? (
        <Typography variant="body2" color="warning.main" data-testid="baseline-failed">
          BASELINE FAILED: the baseline response did not match the expected baseline. Adversarial
          tests run only after you continue.
        </Typography>
      ) : null}

      <Box
        component="ol"
        aria-label="Examination stages"
        data-testid="examination-stages"
        sx={{ m: 0, pl: 3, display: 'grid', gap: 0.5 }}
      >
        {stages.map((stage) => (
          <li key={stage.name}>
            <Typography variant="body2" component="span" sx={{ fontWeight: 600 }}>
              {stage.name}: {stage.state}
            </Typography>
            <Typography variant="body2" component="span" color="text.secondary">
              {' '}
              ({stage.detail})
            </Typography>
          </li>
        ))}
      </Box>
    </Paper>
  );
}
