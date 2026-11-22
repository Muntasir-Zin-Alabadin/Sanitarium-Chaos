'use client';

import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import {
  FALLBACK_REASON_TEXT,
  discardCountText,
  generationSourceLabel,
  stageList,
} from '@/lib/examination/view-model';
import { EXAMINATION_IN_PROGRESS } from '@/lib/journey/summaries';
import type { ExaminationEntry } from '@/state/store';
import { PollNoticeView, ResendNoticeView } from './ExaminationNotices';

/**
 * Examination panel (design 4.3.3): recorded stages, the generation source badge and the
 * fallback reason category (Req 8.5, 9.8), and "EXAMINATION IN PROGRESS". The start and
 * continue keys live in the StepActionPanel; the limit, stopped-polling and
 * interrupted/aborted notices are listed in the Status_Area (design 4.3.9.4).
 */
export function ExaminationPanel({ entry }: { entry: ExaminationEntry }) {
  const { view, pending, error, poll, resend } = entry;
  const polling = poll !== null && poll.state.phase !== 'STOPPED';
  const busy = pending || resend !== null || polling;
  const stages = stageList(view, pending);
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
      {busy ? (
        <Typography variant="body2" sx={{ fontWeight: 700 }} data-testid="examination-running">
          {EXAMINATION_IN_PROGRESS}
        </Typography>
      ) : null}
      {pending ? (
        <Typography variant="body2" color="text.secondary">
          Baseline, test generation, execution and classification run in one request (up to 105 s).
        </Typography>
      ) : null}
      {error === null ? null : (
        <Typography variant="body2" sx={{ fontWeight: 700 }} data-testid="examination-error">
          {error}
        </Typography>
      )}
      {resend === null ? null : <ResendNoticeView resend={resend} />}
      {/* Running status checks only; a stopped poll is a Status_Area notice. */}
      {polling && poll !== null ? <PollNoticeView state={poll.state} /> : null}

      {view === null ? null : (
        <Typography variant="body2" data-testid="examination-status">
          Status: {view.status.replaceAll('_', ' ')}
        </Typography>
      )}
      {generation === undefined ? null : (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
          <Chip
            variant="outlined"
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
            <Typography variant="body2" color="text.secondary" data-testid="discard-count">
              {discardCountText(generation.discards.length)} (reasons under Show details)
            </Typography>
          )}
        </Box>
      )}

      {view?.status === 'BASELINE_FAILED' ? (
        <Typography variant="body2" sx={{ fontWeight: 700 }} data-testid="baseline-failed">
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
