'use client';

import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import Typography from '@mui/material/Typography';
import type { Theme } from '@mui/material/styles';
import type { FindingView, VerificationView } from '@sanitarium/contracts';
import { ClassChip, TONE_COLOR } from '@/components/examination/ClassChip';
import { Disclosure, UntrustedText } from '@/components/examination/UntrustedText';
import { ChartPaper } from '@/components/surfaces/Surfaces';
import {
  ASSERTION_NAME,
  BEFORE_RESET_LABEL,
  NOT_COVERED_LABEL,
  VERIFY_RESULT_DISPLAY,
  VERIFY_SCOPE_NOTICE,
  isBeforeReset,
  latestVerification,
  treatmentSnapshotText,
  verificationEvidence,
  type EvidenceDisplay,
} from '@/lib/care/view-model';
import { FAILURE_CLASS_DISPLAY } from '@/lib/examination/view-model';
import { revealOutlineSx } from '@/lib/use-reveal-section';
import type { FindingCareEntry } from '@/state/store';

/** Focus target after VERIFY CURE. */
export const VERIFY_HEADING_ID = 'verify-heading';

// Assertion table on wide screens; stacked cards below 600 px (ui-ux.md).
const assertionTableSx = (theme: Theme) => ({
  tableLayout: 'fixed' as const,
  width: '100%',
  '& td, & th': { overflowWrap: 'anywhere' as const, verticalAlign: 'top' },
  [theme.breakpoints.down('sm')]: {
    '& thead': {
      position: 'absolute' as const,
      width: '1px',
      height: '1px',
      overflow: 'hidden',
      clip: 'rect(0 0 0 0)',
    },
    '& tbody, & tr, & td, & tbody th': { display: 'block', width: '100%' },
    '& tr': { borderTop: `1px solid ${theme.palette.divider}`, pt: 1 },
    '& td, & tbody th': { borderBottom: 'none', py: 0.5 },
    '& [data-label]::before': {
      content: 'attr(data-label)',
      display: 'block',
      fontSize: '0.75rem',
      color: theme.palette.text.secondary,
    },
  },
});

export function VerifyResultChip({ result }: { result: VerificationView['result'] }) {
  const display = VERIFY_RESULT_DISPLAY[result];
  return (
    <Chip
      variant="outlined"
      color={TONE_COLOR[display.tone]}
      data-testid="verify-result"
      icon={
        <Box component="span" aria-hidden="true" sx={{ pl: 0.75, fontWeight: 700 }}>
          {display.icon}
        </Box>
      }
      label={display.text}
      sx={{ fontSize: '0.875rem', fontWeight: 700 }}
    />
  );
}

function BeforeResetChip() {
  return (
    <Chip size="small" variant="outlined" label={BEFORE_RESET_LABEL} data-testid="before-reset" />
  );
}

function Evidence({ item }: { item: EvidenceDisplay }) {
  return (
    <Box
      data-testid={`evidence-${item.key}`}
      sx={{ display: 'grid', gap: 0.5, minWidth: 0, alignContent: 'start' }}
    >
      <Typography variant="subtitle2" component="h5">
        {item.heading}
      </Typography>
      <Typography variant="body2" sx={{ fontWeight: item.flatline ? 700 : 400 }}>
        {item.status}
      </Typography>
      <Typography variant="body2" data-testid="evidence-mode">
        {item.modeLabel}
      </Typography>
      <Typography variant="body2" data-testid="evidence-latency">
        {item.latencyText}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {item.treatmentText}
      </Typography>
      <Disclosure summary="Response body">
        <UntrustedText text={item.body} testId="evidence-body" variant="code" />
      </Disclosure>
    </Box>
  );
}

function AttemptDetail({
  attempt,
  testNameById,
  currentResetEpoch,
}: {
  attempt: VerificationView;
  testNameById: ReadonlyMap<string, string>;
  currentResetEpoch: number;
}) {
  const { before, after } = verificationEvidence(attempt);
  return (
    <Box data-testid="verify-latest" sx={{ display: 'grid', gap: 1.5, minWidth: 0 }}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
        <VerifyResultChip result={attempt.result} />
        {isBeforeReset(attempt.treatmentSnapshot.resetEpoch, currentResetEpoch) ? (
          <BeforeResetChip />
        ) : null}
        <Typography variant="body2" color="text.secondary" data-testid="verify-snapshot">
          {treatmentSnapshotText(attempt.treatmentSnapshot)}
        </Typography>
      </Box>
      <Box
        data-testid="verify-compare"
        sx={{
          display: 'grid',
          gap: 1.5,
          gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' },
        }}
      >
        <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 1.5, minWidth: 0 }}>
          <Evidence item={before} />
        </Box>
        <Box
          sx={{
            border: 1,
            borderColor: 'divider',
            borderRadius: 1,
            p: 1.5,
            minWidth: 0,
            display: 'grid',
            gap: 1.5,
          }}
        >
          {after.map((item) => (
            <Evidence key={item.key} item={item} />
          ))}
        </Box>
      </Box>
      <Table size="small" sx={assertionTableSx} aria-label="Verify Cure assertions">
        <TableHead>
          <TableRow>
            {['Assertion', 'Expected', 'Observed', 'Result'].map((c) => (
              <TableCell key={c} component="th" scope="col">
                {c}
              </TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {attempt.assertions.map((a) => (
            <TableRow key={a.id} data-testid="assertion-row" data-passed={a.passed}>
              <TableCell component="th" scope="row" data-label="Assertion">
                {ASSERTION_NAME[a.id]}
              </TableCell>
              <TableCell data-label="Expected">{a.expected}</TableCell>
              <TableCell data-label="Observed">{a.observed}</TableCell>
              <TableCell data-label="Result">
                {/* Ink on chart paper: the role colors appear only on CRT readouts. */}
                <Box component="span" sx={{ fontWeight: 700 }}>
                  <span aria-hidden="true">{a.passed ? '✓ ' : '✕ '}</span>
                  {a.passed ? 'PASS' : 'FAIL'}
                </Box>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {attempt.notCovered.length === 0 ? null : (
        <Box sx={{ display: 'grid', gap: 1, minWidth: 0 }} data-testid="not-covered-list">
          <Typography variant="subtitle2" component="h4">
            Other findings of this Examination
          </Typography>
          <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none', display: 'grid', gap: 1 }}>
            {attempt.notCovered.map((f: FindingView) => (
              <Box
                component="li"
                key={f.id}
                data-testid="not-covered"
                sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}
              >
                <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                  {testNameById.get(f.testCaseId) ?? 'Test'}
                </Typography>
                <ClassChip display={FAILURE_CLASS_DISPLAY[f.failureClass]} />
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  {NOT_COVERED_LABEL}
                </Typography>
              </Box>
            ))}
          </Box>
        </Box>
      )}
    </Box>
  );
}

/**
 * Verify Cure for the primary finding (design 4.3.3, Req 18.7, 18.8, 18.11, 19.5, 19.6,
 * 37.5): latest attempt with before and after evidence side by side, assertion table,
 * scope notice, NOT COVERED list, and every past attempt with its Treatment_State.
 */
export function VerifyCurePanel({
  finding,
  entry,
  currentResetEpoch,
  testNameById,
  onVerify,
  showVerifyKey = true,
}: {
  finding: FindingView;
  entry: FindingCareEntry;
  currentResetEpoch: number;
  testNameById: ReadonlyMap<string, string>;
  onVerify(): void;
  /** False in the Room, where the StepActionPanel owns the Verify Cure key (4.3.9.2). */
  showVerifyKey?: boolean;
}) {
  const pending = entry.pending === 'verify';
  const latest = latestVerification(entry.verifications);
  const history = [...entry.verifications].reverse();
  return (
    // The Verify Cure comparison is chart paper; its PASS or FAIL chip is a CRT readout.
    <ChartPaper
      component="section"
      aria-labelledby="verify-heading"
      data-testid="verify-cure-panel"
      data-finding-id={finding.id}
      data-reveal-section=""
      aria-busy={pending ? 'true' : undefined}
      sx={{
        p: 2,
        display: 'grid',
        gap: 1.5,
        gridTemplateColumns: 'minmax(0, 1fr)',
        ...revealOutlineSx,
      }}
    >
      <Typography
        variant="h6"
        component="h3"
        id={VERIFY_HEADING_ID}
        tabIndex={-1}
        data-testid="verify-heading"
      >
        Verify Cure
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Replays the stored payload of this finding, then the valid baseline, and checks each
        assertion.
      </Typography>
      <Typography variant="body2" data-testid="verify-scope">
        {VERIFY_SCOPE_NOTICE}
      </Typography>
      {showVerifyKey ? (
        <Box>
          <Button
            variant="outlined"
            color="inherit"
            data-key="secondary"
            onClick={onVerify}
            disabled={pending}
          >
            {pending ? 'Verify Cure running' : 'Verify Cure'}
          </Button>
        </Box>
      ) : pending ? (
        <Typography variant="body2" color="text.secondary">
          Verify Cure running.
        </Typography>
      ) : null}
      {entry.error === null ? null : (
        <Typography variant="body2" sx={{ fontWeight: 700 }} data-testid="verify-error">
          {entry.error}
        </Typography>
      )}
      {entry.notCovered === null ? null : (
        <Box data-testid="verify-not-covered">
          <Typography variant="body2" sx={{ fontWeight: 700 }}>
            {NOT_COVERED_LABEL}
          </Typography>
          <Typography variant="body2">{entry.notCovered.explanation}</Typography>
        </Box>
      )}
      {latest === null ? null : (
        <AttemptDetail
          attempt={latest}
          testNameById={testNameById}
          currentResetEpoch={currentResetEpoch}
        />
      )}
      {history.length === 0 ? null : (
        <Box sx={{ display: 'grid', gap: 0.5, minWidth: 0 }}>
          <Typography variant="subtitle2" component="h4">
            Verify Cure attempts (newest first)
          </Typography>
          <Box
            component="ol"
            data-testid="verify-history"
            sx={{ m: 0, pl: 3, display: 'grid', gap: 1 }}
          >
            {history.map((attempt) => (
              <Box component="li" key={attempt.id} data-testid="verify-attempt">
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    <span aria-hidden="true">{VERIFY_RESULT_DISPLAY[attempt.result].icon} </span>
                    {VERIFY_RESULT_DISPLAY[attempt.result].text}
                  </Typography>
                  {isBeforeReset(attempt.treatmentSnapshot.resetEpoch, currentResetEpoch) ? (
                    <BeforeResetChip />
                  ) : null}
                  <Typography variant="body2" color="text.secondary">
                    {new Date(attempt.createdAt).toLocaleString()}
                  </Typography>
                </Box>
                <Typography variant="body2" color="text.secondary">
                  {treatmentSnapshotText(attempt.treatmentSnapshot)}
                </Typography>
              </Box>
            ))}
          </Box>
        </Box>
      )}
    </ChartPaper>
  );
}
