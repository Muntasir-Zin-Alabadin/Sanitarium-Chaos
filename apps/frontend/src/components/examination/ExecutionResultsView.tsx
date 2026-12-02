'use client';

import { Fragment } from 'react';
import Box from '@mui/material/Box';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import Typography from '@mui/material/Typography';
import type { Theme } from '@mui/material/styles';
import type { ExaminationView, ExpectedBaseline } from '@sanitarium/contracts';
import { resultRows, type ResultRow } from '@/lib/examination/view-model';
import { ClassChip } from './ClassChip';
import { Disclosure, UntrustedText } from './UntrustedText';

const COLUMNS = [
  'Test',
  'Category',
  'Source',
  'Expected',
  'Status',
  'Class',
  'Latency',
  'Mode',
] as const;

// Table on wide screens; stacked cards (one block per row, labels from data-label)
// below the md breakpoint, so nothing scrolls sideways from 360 px (ui-ux.md).
const tableSx = (theme: Theme) => ({
  tableLayout: 'auto' as const,
  width: '100%',
  minWidth: '64rem',
  '& td, & th': {
    overflowWrap: 'break-word' as const,
    wordBreak: 'normal' as const,
    hyphens: 'none' as const,
    verticalAlign: 'top',
  },
  '& [data-label="Source"]': { minWidth: '12rem' },
  '& [data-label="Class"]': { minWidth: '14rem' },
  '& [data-label="Mode"]': { minWidth: '12rem' },
  [theme.breakpoints.down('md')]: {
    minWidth: 0,
    '& [data-label="Source"], & [data-label="Class"], & [data-label="Mode"]': { minWidth: 0 },
    '& thead': {
      position: 'absolute' as const,
      width: '1px',
      height: '1px',
      overflow: 'hidden',
      clip: 'rect(0 0 0 0)',
    },
    '& tbody, & tr, & td, & tbody th': { display: 'block', width: '100%' },
    '& tr[data-row="result"]': {
      borderTop: `1px solid ${theme.palette.divider}`,
      pt: 1,
    },
    '& td, & tbody th': { borderBottom: 'none', py: 0.5 },
    '& [data-label]::before': {
      content: 'attr(data-label)',
      display: 'block',
      fontSize: '0.75rem',
      color: theme.palette.text.secondary,
    },
  },
});

function Evidence({ row }: { row: ResultRow }) {
  if (row.body === null && row.stackTrace === null && row.aiNote === null) return null;
  return (
    <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'minmax(0, 1fr)' }}>
      {row.aiNote === null ? null : (
        <Box>
          <Typography variant="caption" color="text.secondary" component="p">
            AI NOTE (UNTRUSTED)
          </Typography>
          <UntrustedText text={row.aiNote} />
        </Box>
      )}
      {row.body === null ? null : (
        <Disclosure summary={row.bodyTruncated ? 'Response body (truncated)' : 'Response body'}>
          <UntrustedText text={row.body} testId="result-body" variant="code" />
        </Disclosure>
      )}
      {row.stackTrace === null ? null : (
        <Disclosure summary="Synthetic stack trace">
          <UntrustedText text={row.stackTrace} testId="result-stack" variant="code" />
        </Disclosure>
      )}
    </Box>
  );
}

function Row({ row }: { row: ResultRow }) {
  return (
    <Fragment>
      <TableRow data-row="result" data-testid="result-row" data-kind={row.kind}>
        <TableCell data-label="Test" component="th" scope="row">
          {row.name}
        </TableCell>
        <TableCell data-label="Category">{row.category}</TableCell>
        <TableCell data-label="Source">{row.sourceLabel || 'Baseline'}</TableCell>
        <TableCell data-label="Expected">{row.expectedText}</TableCell>
        <TableCell data-label="Status" data-testid="result-status">
          {row.statusText}
          {row.flatline ? ' (flatline)' : ''}
        </TableCell>
        <TableCell data-label="Class">
          {row.classDisplay === null ? '' : <ClassChip display={row.classDisplay} />}
        </TableCell>
        <TableCell data-label="Latency" data-testid="result-latency">
          {row.latencyText}
        </TableCell>
        <TableCell data-label="Mode" data-testid="result-mode">
          {row.modeLabel}
        </TableCell>
      </TableRow>
      {row.body === null && row.stackTrace === null && row.aiNote === null ? null : (
        <TableRow data-row="evidence">
          <TableCell colSpan={COLUMNS.length} data-label="Evidence">
            <Evidence row={row} />
          </TableCell>
        </TableRow>
      )}
    </Fragment>
  );
}

/** Baseline plus adversarial results (design 4.3.3, Req 27.3, 37.3, 37.4, 38.18). */
export function ExecutionResultsView({
  view,
  expectedBaseline,
}: {
  view: ExaminationView;
  expectedBaseline?: ExpectedBaseline;
}) {
  const rows = resultRows(view, expectedBaseline);
  return (
    <Box
      component="section"
      aria-labelledby="results-heading"
      data-testid="execution-results"
      sx={{ display: 'grid', gap: 1, minWidth: 0 }}
    >
      <Typography variant="h6" component="h3" id="results-heading">
        Execution results
      </Typography>
      {rows.length === 0 ? (
        <Typography color="text.secondary">No results recorded.</Typography>
      ) : (
        <Box sx={{ overflowX: 'auto', maxWidth: '100%', minWidth: 0 }} data-testid="results-scroll">
          <Table size="small" sx={tableSx}>
            <TableHead>
              <TableRow>
                {COLUMNS.map((c) => (
                  <TableCell key={c} component="th" scope="col">
                    {c}
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((row) => (
                <Row key={row.key} row={row} />
              ))}
            </TableBody>
          </Table>
        </Box>
      )}
    </Box>
  );
}
