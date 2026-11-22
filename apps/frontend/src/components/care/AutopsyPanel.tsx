'use client';

import type { ReactNode } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Typography from '@mui/material/Typography';
import type { AutopsyView, FindingView } from '@sanitarium/contracts';
import { UntrustedText } from '@/components/examination/UntrustedText';
import { ChartPaper } from '@/components/surfaces/Surfaces';
import { autopsyDisplay } from '@/lib/care/view-model';
import type { FindingCareEntry } from '@/state/store';
import { CodeCompare } from './CodeCompare';

function Block({
  heading,
  testId,
  children,
}: {
  heading: string;
  testId: string;
  children: ReactNode;
}) {
  return (
    <Box
      data-testid={testId}
      sx={{
        display: 'grid',
        gap: 0.5,
        minWidth: 0,
        border: 1,
        borderColor: 'divider',
        borderRadius: 1,
        p: 1.5,
      }}
    >
      <Typography variant="caption" color="text.secondary" component="p">
        {heading}
      </Typography>
      {children}
    </Box>
  );
}

/**
 * Autopsy of one finding (design 4.3.3, Req 15): the deterministic observation and the
 * interpretation are separate blocks; root cause, remediation, evidence and the copyable
 * code comparison follow. Report text is rendered as text nodes only (Req 16.5).
 */
export function AutopsyPanel({
  finding,
  testName,
  entry,
  autopsy,
  onRequest,
}: {
  finding: FindingView;
  testName: string;
  entry: FindingCareEntry;
  autopsy: AutopsyView | null;
  onRequest(): void;
}) {
  const pending = entry.pending === 'autopsy';
  const display = autopsy === null ? null : autopsyDisplay(autopsy.report);
  return (
    // The AutopsyReport is chart paper with dark ink (design 4.3.6).
    <ChartPaper
      component="section"
      aria-labelledby="autopsy-heading"
      data-testid="autopsy-panel"
      data-finding-id={finding.id}
      sx={{ p: 2, display: 'grid', gap: 1.5, gridTemplateColumns: 'minmax(0, 1fr)' }}
    >
      <Typography
        variant="h6"
        component="h3"
        id="autopsy-heading"
        sx={{ overflowWrap: 'anywhere' }}
      >
        Autopsy: {testName}
      </Typography>
      {autopsy === null ? (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
          <Button
            variant="outlined"
            color="inherit"
            data-key="secondary"
            onClick={onRequest}
            disabled={pending}
          >
            {pending ? 'Autopsy in progress' : 'Request Autopsy'}
          </Button>
          <Typography variant="body2" color="text.secondary">
            A separate request of up to 25 s. It edits no source file.
          </Typography>
        </Box>
      ) : null}
      {entry.error === null ? null : (
        <Typography variant="body2" sx={{ fontWeight: 700 }} data-testid="autopsy-error">
          {entry.error}
        </Typography>
      )}
      {autopsy === null || display === null ? null : (
        <Box sx={{ display: 'grid', gap: 1.5, minWidth: 0 }} data-testid="autopsy-report">
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
            <Chip
              variant="outlined"
              label={`Autopsy source: ${display.sourceLabel}`}
              data-testid="autopsy-source"
              sx={{ height: 'auto', '& .MuiChip-label': { whiteSpace: 'normal' } }}
            />
            {display.fallbackReasonText === null ? null : (
              <Typography variant="body2" color="text.secondary" data-testid="autopsy-fallback">
                Fallback reason: {display.fallbackReasonText}
              </Typography>
            )}
            <Typography variant="body2" color="text.secondary">
              Severity {autopsy.report.severity}, confidence {autopsy.report.confidence}
            </Typography>
          </Box>
          <Block heading="DETERMINISTIC OBSERVATION" testId="autopsy-observation">
            <Typography variant="body2">{finding.deterministicObservation}</Typography>
            <Typography variant="body2" color="text.secondary">
              {finding.justification}
            </Typography>
          </Block>
          <Block heading={display.interpretationHeading} testId="autopsy-interpretation">
            <UntrustedText text={autopsy.report.interpretation} />
            {display.aiNotice === null ? null : (
              <Typography variant="body2" color="text.secondary" data-testid="autopsy-ai-notice">
                {display.aiNotice}
              </Typography>
            )}
          </Block>
          <Box sx={{ display: 'grid', gap: 0.5, minWidth: 0 }}>
            <Typography variant="subtitle2" component="h4">
              Probable root cause
            </Typography>
            <UntrustedText text={autopsy.report.probableRootCause} testId="autopsy-root-cause" />
          </Box>
          <Box sx={{ display: 'grid', gap: 0.5, minWidth: 0 }}>
            <Typography variant="subtitle2" component="h4">
              Recommended remediation
            </Typography>
            <UntrustedText text={autopsy.report.remediation} testId="autopsy-remediation" />
          </Box>
          {autopsy.report.evidence.length === 0 ? null : (
            <Box sx={{ display: 'grid', gap: 0.5, minWidth: 0 }}>
              <Typography variant="subtitle2" component="h4">
                Evidence
              </Typography>
              <Box component="ul" sx={{ m: 0, pl: 3, display: 'grid', gap: 0.5 }}>
                {autopsy.report.evidence.map((line, i) => (
                  <Typography
                    component="li"
                    variant="body2"
                    key={i}
                    sx={{ overflowWrap: 'anywhere' }}
                  >
                    {line}
                  </Typography>
                ))}
              </Box>
            </Box>
          )}
          {display.code === null ? null : (
            <CodeCompare
              heading={display.code.heading}
              before={display.code.before}
              after={display.code.after}
              exactPatch={display.code.exactPatch}
            />
          )}
          {autopsy.report.forensicCommentary === '' ? null : (
            <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
              Forensic commentary: {autopsy.report.forensicCommentary}
            </Typography>
          )}
        </Box>
      )}
    </ChartPaper>
  );
}
