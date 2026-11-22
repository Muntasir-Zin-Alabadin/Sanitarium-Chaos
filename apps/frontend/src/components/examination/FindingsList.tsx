'use client';

import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Typography from '@mui/material/Typography';
import type { ExaminationView } from '@sanitarium/contracts';
import { PaperMarginDecor, paperDecorSx } from '@/components/decay/decorations/SurfaceDecor';
import { FindingStamp } from '@/components/decay/Stamp';
import { ChartPaper } from '@/components/surfaces/Surfaces';
import {
  FAILURE_CLASS_DISPLAY,
  categoryText,
  expectedOutcomeText,
} from '@/lib/examination/view-model';
import {
  BEFORE_RESET_LABEL,
  NOT_RESOLVED_TEXT,
  autopsyAvailable,
  isBeforeReset,
} from '@/lib/care/view-model';
import { ClassChip } from './ClassChip';
import { Disclosure, UntrustedText } from './UntrustedText';

/**
 * Findings of one Examination (design 4.3.3). The deterministic observation and the AI
 * interpretation are separate blocks (Req 14.4); every recorded text is a text node.
 */
export function FindingsList({
  view,
  currentResetEpoch,
  selectedFindingId = null,
  onSelectAutopsy,
}: {
  view: ExaminationView;
  /** The Patient's current reset epoch; when absent the recorded `beforeReset` is used. */
  currentResetEpoch?: number;
  selectedFindingId?: string | null;
  /** Shows an Autopsy button on every finding that can have one. */
  onSelectAutopsy?: (findingId: string) => void;
}) {
  const testById = new Map(view.testCases.map((t) => [t.id, t]));
  const findings = [...view.findings].sort(
    (a, b) =>
      (testById.get(a.testCaseId)?.ordinal ?? 0) - (testById.get(b.testCaseId)?.ordinal ?? 0),
  );
  return (
    <Box
      component="section"
      aria-labelledby="findings-heading"
      data-testid="findings-list"
      sx={{ display: 'grid', gap: 1, minWidth: 0 }}
    >
      <Typography variant="h6" component="h3" id="findings-heading">
        Findings
      </Typography>
      {findings.length === 0 ? (
        <Typography color="text.secondary">No findings recorded.</Typography>
      ) : (
        <Box
          component="ul"
          sx={{
            listStyle: 'none',
            m: 0,
            p: 0,
            display: 'grid',
            gap: 1.5,
            gridTemplateColumns: 'minmax(0, 1fr)',
          }}
        >
          {findings.map((finding) => {
            const testCase = testById.get(finding.testCaseId);
            const beforeReset =
              currentResetEpoch === undefined
                ? finding.beforeReset
                : isBeforeReset(finding.resetEpoch, currentResetEpoch);
            const selected = finding.id === selectedFindingId;
            return (
              <ChartPaper
                component="li"
                key={finding.id}
                data-testid="finding"
                data-primary={finding.isPrimary}
                sx={{ p: 2, ...paperDecorSx, display: 'grid', gap: 1, minWidth: 0 }}
              >
                <PaperMarginDecor />
                <FindingStamp failureClass={finding.failureClass} />
                <Typography variant="subtitle1" component="h4" sx={{ overflowWrap: 'anywhere' }}>
                  {testCase?.name ?? 'Test'}
                  {testCase === undefined ? '' : ` (${categoryText(testCase.category)})`}
                </Typography>
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                  <ClassChip display={FAILURE_CLASS_DISPLAY[finding.failureClass]} />
                  {finding.isPrimary ? (
                    <Chip
                      size="small"
                      variant="outlined"
                      label="PRIMARY VULNERABILITY"
                      data-testid="primary-marker"
                    />
                  ) : null}
                  {beforeReset ? (
                    <Chip
                      size="small"
                      variant="outlined"
                      label={BEFORE_RESET_LABEL}
                      data-testid="before-reset"
                    />
                  ) : null}
                </Box>
                {!finding.isPrimary && autopsyAvailable(finding) ? (
                  <Typography variant="body2" data-testid="not-resolved">
                    {NOT_RESOLVED_TEXT}
                  </Typography>
                ) : null}
                <Typography variant="body2" color="text.secondary">
                  Severity {finding.severity}, confidence {finding.confidence}, rule{' '}
                  {finding.ruleId}
                </Typography>
                <Typography variant="body2">{finding.justification}</Typography>
                <Typography variant="body2" color="text.secondary">
                  Expected: {expectedOutcomeText(finding.expected)}. Observed status{' '}
                  {finding.actual.status}.
                </Typography>
                <Box data-testid="deterministic-observation">
                  <Typography variant="caption" color="text.secondary" component="p">
                    DETERMINISTIC OBSERVATION
                  </Typography>
                  <Typography variant="body2">{finding.deterministicObservation}</Typography>
                </Box>
                <Box data-testid="ai-interpretation">
                  <Typography variant="caption" color="text.secondary" component="p">
                    AI INTERPRETATION
                  </Typography>
                  {finding.aiInterpretation === undefined ? (
                    <Typography variant="body2" color="text.secondary">
                      None recorded.
                    </Typography>
                  ) : (
                    <UntrustedText text={finding.aiInterpretation} />
                  )}
                </Box>
                {finding.actual.bodyExcerpt === '' ? null : (
                  <Disclosure summary="Response excerpt">
                    <UntrustedText text={finding.actual.bodyExcerpt} />
                  </Disclosure>
                )}
                {onSelectAutopsy !== undefined && autopsyAvailable(finding) ? (
                  <Box>
                    <Button
                      size="small"
                      variant={selected ? 'contained' : 'outlined'}
                      aria-pressed={selected}
                      onClick={() => onSelectAutopsy(finding.id)}
                      data-testid="open-autopsy"
                    >
                      {selected ? 'Autopsy shown below' : 'Open Autopsy'}
                    </Button>
                  </Box>
                ) : null}
              </ChartPaper>
            );
          })}
        </Box>
      )}
    </Box>
  );
}
