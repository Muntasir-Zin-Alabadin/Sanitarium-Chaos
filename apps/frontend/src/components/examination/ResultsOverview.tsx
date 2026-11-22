'use client';

import { useId, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Typography from '@mui/material/Typography';
import type { ExaminationView, ExpectedBaseline } from '@sanitarium/contracts';
import { AI_NOTE_LABEL, BEFORE_RESET_LABEL, NOT_COVERED_LABEL } from '@/lib/care/view-model';
import {
  NO_PRIMARY_SENTENCE,
  rejectionLineText,
  resultsOverview,
  type FindingCare,
  type PrimaryChart,
  type ShortCard,
} from '@/lib/examination/results-overview';
import { PRIMARY_KEY_LABEL } from '@/lib/journey/summaries';
import { PaperMarginDecor, paperDecorSx } from '@/components/decay/decorations/SurfaceDecor';
import { FindingStamp } from '@/components/decay/Stamp';
import { ChartPaper } from '@/components/surfaces/Surfaces';
import { ClassChip } from './ClassChip';
import { ExecutionResultsView } from './ExecutionResultsView';
import { FindingsList } from './FindingsList';
import { UntrustedText } from './UntrustedText';

// Grouped results view (design 4.3.9.3, Req 27.24a, 27.24b, 27.25, 27.26). Every control
// here is a secondary key (`data-key="secondary"`); the one primary key lives in the
// StepActionPanel.

export interface ResultsOverviewProps {
  view: ExaminationView;
  currentResetEpoch: number;
  careByFinding?: Readonly<Record<string, FindingCare | undefined>>;
  expectedBaseline?: ExpectedBaseline;
  /** An Examination is running: controls stay focusable with `aria-disabled`. */
  inactive?: boolean;
  selectedFindingId?: string | null;
  onSelectAutopsy(findingId: string): void;
  onVerifyCure(findingId: string): void;
  onContinue(examinationId: string): void;
  /** Initial state of the toggles (tests render static markup). */
  defaultDetailsOpen?: boolean;
  defaultRejectionsOpen?: boolean;
}

const tabular = { fontVariantNumeric: 'tabular-nums' } as const;

function Label({ text, testId }: { text: string; testId: string }) {
  return (
    <Chip
      size="small"
      variant="outlined"
      label={text}
      data-testid={testId}
      sx={{
        height: 'auto',
        maxWidth: '100%',
        '& .MuiChip-label': { whiteSpace: 'normal', ...tabular },
      }}
    />
  );
}

function SecondaryKey({
  label,
  testId,
  inactive,
  onPress,
  pressed,
}: {
  label: string;
  testId: string;
  inactive: boolean;
  onPress(): void;
  pressed?: boolean;
}) {
  return (
    <Button
      size="small"
      variant="outlined"
      color="inherit"
      data-key="secondary"
      data-testid={testId}
      aria-pressed={pressed}
      aria-disabled={inactive ? 'true' : undefined}
      onClick={() => {
        if (!inactive) onPress();
      }}
    >
      {label}
    </Button>
  );
}

function Field({ name, value }: { name: string; value: string }) {
  if (value === '') return null;
  return (
    <Typography variant="body2" sx={{ ...tabular, overflowWrap: 'anywhere' }}>
      <Box component="span" sx={{ fontWeight: 600 }}>
        {name}:
      </Box>{' '}
      {value}
    </Typography>
  );
}

function PrimaryChartView({
  chart,
  inactive,
  selected,
  onSelectAutopsy,
}: {
  chart: PrimaryChart;
  inactive: boolean;
  selected: boolean;
  onSelectAutopsy(findingId: string): void;
}) {
  return (
    <ChartPaper
      component="article"
      data-testid="primary-chart"
      aria-labelledby="primary-chart-heading"
      sx={{
        p: 2,
        ...paperDecorSx,
        display: 'grid',
        gap: 1,
        gridTemplateColumns: 'minmax(0, 1fr)',
      }}
    >
      <PaperMarginDecor />
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
        {/* Finding-chart stamp: names only the recorded Failure_Class. */}
        <FindingStamp failureClass={chart.finding.failureClass} />
        {chart.beforeReset ? <Label text={BEFORE_RESET_LABEL} testId="before-reset" /> : null}
      </Box>
      <Typography
        variant="subtitle1"
        component="h4"
        id="primary-chart-heading"
        sx={{ overflowWrap: 'anywhere' }}
      >
        Primary finding: {chart.testName}
      </Typography>
      <Box>
        <ClassChip display={chart.classDisplay} />
      </Box>
      <Field name="Category" value={chart.category} />
      <Field name="Source" value={chart.sourceLabel} />
      <Field name="Expected" value={chart.expectedText} />
      <Field name="Status" value={chart.statusText} />
      <Field name="Latency" value={chart.latencyText} />
      <Field name="Mode" value={chart.modeLabel} />
      {chart.aiNote === null ? null : (
        <Box data-testid="primary-ai-note">
          <Typography variant="caption" component="p" sx={{ fontWeight: 700 }}>
            {AI_NOTE_LABEL}
          </Typography>
          <UntrustedText text={chart.aiNote} />
        </Box>
      )}
      {chart.payloadText === '' ? null : (
        <Box>
          <Typography variant="caption" component="p">
            Payload
          </Typography>
          <UntrustedText text={chart.payloadText} testId="primary-payload" />
        </Box>
      )}
      {chart.body === null ? null : (
        <Box>
          <Typography variant="caption" component="p">
            Response body excerpt
          </Typography>
          <UntrustedText text={chart.body} testId="primary-body" />
        </Box>
      )}
      {chart.stackTrace === null ? null : (
        <Box>
          <Typography variant="caption" component="p">
            Synthetic stack trace excerpt
          </Typography>
          <UntrustedText text={chart.stackTrace} testId="primary-stack" />
        </Box>
      )}
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
        <Typography variant="body2" data-testid="primary-autopsy-entry">
          {chart.autopsy === null ? 'Autopsy: not performed yet.' : 'Autopsy: report recorded.'}
        </Typography>
        {chart.autopsy === null ? null : (
          <SecondaryKey
            label={selected ? 'Autopsy shown below' : 'Show Autopsy'}
            testId="primary-show-autopsy"
            inactive={inactive}
            pressed={selected}
            onPress={() => onSelectAutopsy(chart.finding.id)}
          />
        )}
      </Box>
    </ChartPaper>
  );
}

function ShortCardView({
  card,
  inactive,
  selected,
  onSelectAutopsy,
  onVerifyCure,
}: {
  card: ShortCard;
  inactive: boolean;
  selected: boolean;
  onSelectAutopsy(findingId: string): void;
  onVerifyCure(findingId: string): void;
}) {
  return (
    <ChartPaper
      component="li"
      data-testid="short-card"
      sx={{ p: 1.5, ...paperDecorSx, display: 'grid', gap: 0.75, minWidth: 0 }}
    >
      <PaperMarginDecor />
      <FindingStamp failureClass={card.finding.failureClass} />
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
        <ClassChip display={card.classDisplay} />
        {card.beforeReset ? <Label text={BEFORE_RESET_LABEL} testId="before-reset" /> : null}
      </Box>
      <Typography variant="body2" sx={{ ...tabular, overflowWrap: 'anywhere' }}>
        {card.testName}: status {card.statusText}
      </Typography>
      {card.sourceLabel === '' ? null : (
        <Typography variant="body2" data-testid="short-card-source">
          Source: {card.sourceLabel}
        </Typography>
      )}
      {card.notCovered ? (
        <Typography variant="body2" sx={{ fontWeight: 700 }} data-testid="not-covered">
          {NOT_COVERED_LABEL}
        </Typography>
      ) : null}
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
        <SecondaryKey
          label={selected ? 'Autopsy shown below' : 'Open Autopsy'}
          testId="short-card-autopsy"
          inactive={inactive}
          pressed={selected}
          onPress={() => onSelectAutopsy(card.finding.id)}
        />
        <SecondaryKey
          label="Verify Cure"
          testId="short-card-verify"
          inactive={inactive}
          onPress={() => onVerifyCure(card.finding.id)}
        />
      </Box>
    </ChartPaper>
  );
}

export function ResultsOverview(props: ResultsOverviewProps) {
  const { view, currentResetEpoch, careByFinding = {}, inactive = false } = props;
  const selectedFindingId = props.selectedFindingId ?? null;
  const [detailsOpen, setDetailsOpen] = useState(props.defaultDetailsOpen ?? false);
  const [rejectionsOpen, setRejectionsOpen] = useState(props.defaultRejectionsOpen ?? false);
  const baseId = useId();
  const detailsId = `${baseId}-details`;
  const rejectionsId = `${baseId}-rejections`;
  const model = resultsOverview(view, currentResetEpoch, careByFinding);
  const { labels } = model;
  const rejectionText = rejectionLineText(model.rejections.length);

  return (
    <Box
      component="section"
      aria-labelledby="results-overview-heading"
      data-testid="results-overview"
      sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'minmax(0, 1fr)' }}
    >
      <Typography variant="h6" component="h3" id="results-overview-heading">
        Results
      </Typography>

      <Box
        data-testid="results-label-line"
        sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}
      >
        {labels.sourceLabel === null ? null : (
          <Label
            testId="overview-source"
            text={
              labels.fallbackReasonText === null
                ? labels.sourceLabel
                : `${labels.sourceLabel} (reason: ${labels.fallbackReasonText})`
            }
          />
        )}
        {labels.discardText === null ? null : (
          <Label text={labels.discardText} testId="overview-discards" />
        )}
        {labels.modeLabels.map((label) => (
          <Label key={label} text={label} testId="overview-mode" />
        ))}
        {labels.stopped === null ? null : (
          <Label
            testId="overview-stopped"
            text={`${labels.stopped.title}: ${labels.stopped.completed} completed, ${labels.stopped.notExecuted} not executed`}
          />
        )}
        {labels.baselineFailed ? (
          <>
            <Label text="BASELINE_FAILED" testId="overview-baseline-failed" />
            <SecondaryKey
              label={PRIMARY_KEY_LABEL.CONTINUE_EXAMINATION}
              testId="overview-continue"
              inactive={inactive}
              onPress={() => props.onContinue(view.id)}
            />
          </>
        ) : null}
        {labels.notExecutedText === null ? null : (
          <Label text={labels.notExecutedText} testId="overview-not-executed" />
        )}
        {labels.beforeReset ? (
          <Label text={BEFORE_RESET_LABEL} testId="overview-before-reset" />
        ) : null}
      </Box>

      {model.primary === null ? (
        <Typography variant="body1" data-testid="no-primary">
          {NO_PRIMARY_SENTENCE}
        </Typography>
      ) : (
        <PrimaryChartView
          chart={model.primary}
          inactive={inactive}
          selected={model.primary.finding.id === selectedFindingId}
          onSelectAutopsy={props.onSelectAutopsy}
        />
      )}

      {model.others.length === 0 ? null : (
        <Box
          component="ul"
          aria-label="Other findings"
          sx={{
            listStyle: 'none',
            m: 0,
            p: 0,
            display: 'grid',
            gap: 1,
            gridTemplateColumns: 'minmax(0, 1fr)',
          }}
        >
          {model.others.map((card) => (
            <ShortCardView
              key={card.finding.id}
              card={card}
              inactive={inactive}
              selected={card.finding.id === selectedFindingId}
              onSelectAutopsy={props.onSelectAutopsy}
              onVerifyCure={props.onVerifyCure}
            />
          ))}
        </Box>
      )}

      {rejectionText === null ? null : (
        <Box data-testid="rejections-line" sx={{ display: 'grid', gap: 0.5 }}>
          <Box>
            <Button
              type="button"
              size="small"
              variant="text"
              color="inherit"
              data-key="secondary"
              data-testid="rejections-toggle"
              aria-expanded={rejectionsOpen}
              aria-controls={rejectionsId}
              onClick={() => setRejectionsOpen((open) => !open)}
              sx={tabular}
            >
              {rejectionText}
            </Button>
          </Box>
          <Box component="ul" id={rejectionsId} hidden={!rejectionsOpen} sx={{ m: 0, pl: 3 }}>
            {rejectionsOpen
              ? model.rejections.map((line) => (
                  <li key={line.key}>
                    <Typography variant="body2" sx={{ ...tabular, overflowWrap: 'anywhere' }}>
                      {line.testName}: status {line.statusText}
                    </Typography>
                  </li>
                ))
              : null}
          </Box>
        </Box>
      )}

      <Box>
        <Button
          type="button"
          variant="outlined"
          color="inherit"
          data-key="secondary"
          data-testid="show-details"
          aria-expanded={detailsOpen}
          aria-controls={detailsId}
          onClick={() => setDetailsOpen((open) => !open)}
        >
          Show details
        </Button>
      </Box>
      <Box
        id={detailsId}
        data-testid="results-details"
        hidden={!detailsOpen}
        sx={{
          display: detailsOpen ? 'grid' : 'none',
          gap: 2,
          gridTemplateColumns: 'minmax(0, 1fr)',
        }}
      >
        {detailsOpen ? (
          <>
            {model.discards.length === 0 ? null : (
              <Box component="section" aria-labelledby={`${baseId}-discards`}>
                <Typography variant="subtitle2" component="h4" id={`${baseId}-discards`}>
                  Discarded AI items
                </Typography>
                <Box component="ul" data-testid="discard-log" sx={{ m: 0, pl: 3 }}>
                  {model.discards.map((line) => (
                    <li key={line.key}>
                      <Typography variant="body2" sx={tabular}>
                        {line.text}
                      </Typography>
                    </li>
                  ))}
                </Box>
              </Box>
            )}
            <ExecutionResultsView view={view} expectedBaseline={props.expectedBaseline} />
            <FindingsList
              view={view}
              currentResetEpoch={currentResetEpoch}
              selectedFindingId={selectedFindingId}
              onSelectAutopsy={props.onSelectAutopsy}
            />
          </>
        ) : null}
      </Box>
    </Box>
  );
}
