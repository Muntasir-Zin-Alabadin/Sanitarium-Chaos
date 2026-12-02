'use client';

import { useId, useState, type ReactNode } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Typography from '@mui/material/Typography';
import type { ExaminationView, ExpectedBaseline } from '@sanitarium/contracts';
import { AI_NOTE_LABEL, BEFORE_RESET_LABEL, NOT_COVERED_LABEL } from '@/lib/care/view-model';
import {
  NO_PRIMARY_SENTENCE,
  autopsyKeyState,
  coverageSentence,
  rejectionLineText,
  resultsOverview,
  type FindingCare,
  type PrimaryChart,
  type ShortCard,
} from '@/lib/examination/results-overview';
import { PRIMARY_KEY_LABEL } from '@/lib/journey/summaries';
import { revealOutlineSx } from '@/lib/use-reveal-section';
import { autopsyDrawerId } from '@/components/care/AutopsyPanel';
import { FindingStamp } from '@/components/decay/Stamp';
import { ChartPaper } from '@/components/surfaces/Surfaces';
import { ClassChip } from './ClassChip';
import { ExecutionResultsView } from './ExecutionResultsView';
import { FindingsList } from './FindingsList';
import { UntrustedText } from './UntrustedText';

// Grouped results view (design 4.3.9.3, Req 27.24a, 27.24b, 27.25, 27.26), in journey order:
// label line, primary chart with its inline Autopsy drawer, the care sections (slot), other
// findings with their drawers, folded rejections, Show details. Every control here is a
// secondary key (`data-key="secondary"`); the one primary key lives in the StepActionPanel.

/** Focus target after an Examination finishes. */
export const RESULTS_HEADING_ID = 'results-overview-heading';

export interface ResultsOverviewProps {
  view: ExaminationView;
  currentResetEpoch: number;
  careByFinding?: Readonly<Record<string, FindingCare | undefined>>;
  expectedBaseline?: ExpectedBaseline;
  /** An Examination is running: controls stay focusable with `aria-disabled`. */
  inactive?: boolean;
  /** Findings whose Autopsy drawer is open. */
  openAutopsyIds?: ReadonlySet<string>;
  /** A finding's Autopsy key was pressed (perform the Autopsy, or open or close the drawer). */
  onAutopsyKey(findingId: string): void;
  /** The Autopsy drawer of one finding, rendered directly under its chart or card. */
  renderAutopsy?: (findingId: string) => ReactNode;
  /** Treatment and Verify Cure sections, placed right after the primary chart. */
  afterPrimary?: ReactNode;
  /** The Patient's treatable weakness, used when this Examination has no primary finding. */
  treatableWeakness?: string;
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
  busy = false,
  expanded,
  controls,
}: {
  label: string;
  testId: string;
  inactive: boolean;
  onPress(): void;
  /** The key's request runs: `aria-busy`, presses ignored, the key stays focusable. */
  busy?: boolean;
  expanded?: boolean;
  controls?: string;
}) {
  const off = inactive || busy;
  return (
    <Button
      size="small"
      variant="outlined"
      color="inherit"
      data-key="secondary"
      data-testid={testId}
      aria-expanded={expanded}
      aria-controls={controls}
      aria-busy={busy ? 'true' : undefined}
      aria-disabled={off ? 'true' : undefined}
      onClick={() => {
        if (!off) onPress();
      }}
    >
      {label}
    </Button>
  );
}

/** The Autopsy key of one finding chart or card. */
function AutopsyKey({
  findingId,
  hasReport,
  pending,
  open,
  inactive,
  testId,
  onPress,
}: {
  findingId: string;
  hasReport: boolean;
  pending: boolean;
  open: boolean;
  inactive: boolean;
  testId: string;
  onPress(findingId: string): void;
}) {
  const state = autopsyKeyState(hasReport, pending, open);
  return (
    <SecondaryKey
      label={state.label}
      testId={testId}
      inactive={inactive}
      busy={state.busy}
      expanded={state.expanded}
      controls={open ? autopsyDrawerId(findingId) : undefined}
      onPress={() => onPress(findingId)}
    />
  );
}

const NO_OPEN_IDS: ReadonlySet<string> = new Set();

/** Wrapper of the inline Autopsy drawer under a chart or card. */
function Drawer({ findingId, children }: { findingId: string; children: ReactNode }) {
  return (
    <Box id={autopsyDrawerId(findingId)} data-testid="autopsy-drawer" sx={{ minWidth: 0 }}>
      {children}
    </Box>
  );
}

function Field({ name, value }: { name: string; value: string }) {
  if (value === '') return null;
  return (
    <Typography
      variant="body2"
      sx={{ ...tabular, overflowWrap: 'break-word', wordBreak: 'normal', hyphens: 'none' }}
    >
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
  open,
  onAutopsyKey,
}: {
  chart: PrimaryChart;
  inactive: boolean;
  open: boolean;
  onAutopsyKey(findingId: string): void;
}) {
  return (
    <ChartPaper
      component="article"
      data-testid="primary-chart"
      aria-labelledby="primary-chart-heading"
      sx={{
        p: 2,
        display: 'grid',
        gap: 1,
        gridTemplateColumns: 'minmax(0, 1fr)',
      }}
    >
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
        {/* Finding-chart stamp: names only the recorded Failure_Class. */}
        <FindingStamp failureClass={chart.finding.failureClass} />
        {chart.beforeReset ? <Label text={BEFORE_RESET_LABEL} testId="before-reset" /> : null}
      </Box>
      <Typography variant="caption" component="p" sx={{ fontWeight: 700 }}>
        Primary finding: the one treatable weakness
      </Typography>
      <Typography
        variant="subtitle1"
        component="h4"
        id="primary-chart-heading"
        sx={{ overflowWrap: 'break-word', wordBreak: 'normal', hyphens: 'none' }}
      >
        {chart.testName}
      </Typography>
      <Box>
        <ClassChip display={chart.classDisplay} />
      </Box>
      <Field name="Status" value={chart.statusText} />
      <Field name="Source" value={chart.sourceLabel} />
      <Field name="Category" value={chart.category} />
      <Field name="Expected" value={chart.expectedText} />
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
          <UntrustedText text={chart.payloadText} testId="primary-payload" variant="code" />
        </Box>
      )}
      {chart.body === null ? null : (
        <Box>
          <Typography variant="caption" component="p">
            Response body excerpt
          </Typography>
          <UntrustedText text={chart.body} testId="primary-body" variant="code" />
        </Box>
      )}
      {chart.stackTrace === null ? null : (
        <Box>
          <Typography variant="caption" component="p">
            Synthetic stack trace excerpt
          </Typography>
          <UntrustedText text={chart.stackTrace} testId="primary-stack" variant="code" />
        </Box>
      )}
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
        <Typography variant="body2" data-testid="primary-autopsy-entry">
          {chart.autopsy === null ? 'Autopsy: not performed yet.' : 'Autopsy: report recorded.'}
        </Typography>
        <AutopsyKey
          findingId={chart.finding.id}
          hasReport={chart.autopsy !== null}
          pending={chart.autopsyPending}
          open={open}
          inactive={inactive}
          testId="primary-autopsy-key"
          onPress={onAutopsyKey}
        />
      </Box>
    </ChartPaper>
  );
}

function ShortCardView({
  card,
  treatableWeakness,
  inactive,
  open,
  onAutopsyKey,
}: {
  card: ShortCard;
  treatableWeakness: string | null;
  inactive: boolean;
  open: boolean;
  onAutopsyKey(findingId: string): void;
}) {
  const headingId = `short-card-heading-${card.finding.id}`;
  return (
    // Class chip only (icon, text, color): the red stamp stays on the primary chart.
    <ChartPaper
      component="article"
      data-testid="short-card"
      aria-labelledby={headingId}
      sx={{ p: 1.5, display: 'grid', gap: 0.75, minWidth: 0 }}
    >
      <Typography
        variant="subtitle2"
        component="h4"
        id={headingId}
        data-testid="short-card-title"
        sx={{ overflowWrap: 'break-word', wordBreak: 'normal', hyphens: 'none' }}
      >
        {card.testName}
      </Typography>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
        <ClassChip display={card.classDisplay} />
        {card.beforeReset ? <Label text={BEFORE_RESET_LABEL} testId="before-reset" /> : null}
      </Box>
      <Typography variant="body2" sx={tabular} data-testid="short-card-status">
        Status: {card.statusText}
      </Typography>
      {card.sourceLabel === '' ? null : (
        <Typography variant="body2" data-testid="short-card-source">
          Source: {card.sourceLabel}
        </Typography>
      )}
      {/* One line in place of a Verify Cure key: the treatment covers the primary only. */}
      <Box data-testid="coverage-line" sx={{ display: 'grid', gap: 0.25, minWidth: 0 }}>
        <Typography variant="body2" sx={{ fontWeight: 700 }} data-testid="not-covered">
          {NOT_COVERED_LABEL}
        </Typography>
        <Typography
          variant="body2"
          sx={{ overflowWrap: 'break-word', wordBreak: 'normal', hyphens: 'none' }}
        >
          {coverageSentence(treatableWeakness)}
        </Typography>
      </Box>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
        <AutopsyKey
          findingId={card.finding.id}
          hasReport={card.autopsy !== null}
          pending={card.autopsyPending}
          open={open}
          inactive={inactive}
          testId="short-card-autopsy"
          onPress={onAutopsyKey}
        />
      </Box>
    </ChartPaper>
  );
}

export function ResultsOverview(props: ResultsOverviewProps) {
  const { view, currentResetEpoch, careByFinding = {}, inactive = false } = props;
  const openIds = props.openAutopsyIds ?? NO_OPEN_IDS;
  const drawer = (findingId: string) =>
    openIds.has(findingId) && props.renderAutopsy !== undefined ? (
      <Drawer findingId={findingId}>{props.renderAutopsy(findingId)}</Drawer>
    ) : null;
  const [detailsOpen, setDetailsOpen] = useState(props.defaultDetailsOpen ?? false);
  const [rejectionsOpen, setRejectionsOpen] = useState(props.defaultRejectionsOpen ?? false);
  const baseId = useId();
  const detailsId = `${baseId}-details`;
  const rejectionsId = `${baseId}-rejections`;
  const model = resultsOverview(view, currentResetEpoch, careByFinding);
  const { labels } = model;
  const rejectionText = rejectionLineText(model.rejections.length);

  const treatableWeakness = model.primary?.testName ?? props.treatableWeakness ?? null;

  return (
    <Box
      component="section"
      aria-labelledby={RESULTS_HEADING_ID}
      data-testid="results-overview"
      data-reveal-section=""
      sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'minmax(0, 1fr)', ...revealOutlineSx }}
    >
      <Typography
        variant="h6"
        component="h3"
        id={RESULTS_HEADING_ID}
        tabIndex={-1}
        data-testid="results-heading"
      >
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
        <Box sx={{ display: 'grid', gap: 1, minWidth: 0 }}>
          <PrimaryChartView
            chart={model.primary}
            inactive={inactive}
            open={openIds.has(model.primary.finding.id)}
            onAutopsyKey={props.onAutopsyKey}
          />
          {drawer(model.primary.finding.id)}
        </Box>
      )}

      {props.afterPrimary ?? null}

      {model.others.length === 0 ? null : (
        <Box sx={{ display: 'grid', gap: 1, minWidth: 0 }}>
          <Typography variant="subtitle2" component="p" id={`${baseId}-others`}>
            Other findings
          </Typography>
          <Box
            component="ul"
            aria-labelledby={`${baseId}-others`}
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
              <Box
                component="li"
                key={card.finding.id}
                sx={{ display: 'grid', gap: 1, minWidth: 0 }}
              >
                <ShortCardView
                  card={card}
                  treatableWeakness={treatableWeakness}
                  inactive={inactive}
                  open={openIds.has(card.finding.id)}
                  onAutopsyKey={props.onAutopsyKey}
                />
                {drawer(card.finding.id)}
              </Box>
            ))}
          </Box>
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
                    <Typography
                      variant="body2"
                      sx={{
                        ...tabular,
                        overflowWrap: 'break-word',
                        wordBreak: 'normal',
                        hyphens: 'none',
                      }}
                    >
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
            <FindingsList view={view} currentResetEpoch={currentResetEpoch} />
          </>
        ) : null}
      </Box>
    </Box>
  );
}
