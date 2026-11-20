'use client';

import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { UntrustedText } from '@/components/examination/UntrustedText';
import { CopyButton } from './CopyButton';

/** Before and after code side by side (stacked on narrow screens), each copyable (Req 15.8). */
export function CodeCompare({
  heading,
  before,
  after,
  exactPatch,
}: {
  heading: string;
  before: string;
  after: string;
  exactPatch: boolean;
}) {
  return (
    <Box
      component="section"
      aria-label="Code comparison"
      data-testid="code-compare"
      data-exact-patch={exactPatch}
      sx={{ display: 'grid', gap: 1, minWidth: 0 }}
    >
      <Typography variant="subtitle2" component="h5">
        {heading}
      </Typography>
      <Box
        sx={{
          display: 'grid',
          gap: 1.5,
          gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))' },
        }}
      >
        <Box sx={{ display: 'grid', gap: 0.5, minWidth: 0, alignContent: 'start' }}>
          <Typography variant="caption" color="text.secondary" component="p">
            BEFORE
          </Typography>
          <UntrustedText text={before} testId="code-before" />
          <CopyButton label="Copy before code" text={before} testId="copy-before" />
        </Box>
        <Box sx={{ display: 'grid', gap: 0.5, minWidth: 0, alignContent: 'start' }}>
          <Typography variant="caption" color="text.secondary" component="p">
            AFTER
          </Typography>
          <UntrustedText text={after} testId="code-after" />
          <CopyButton label="Copy after code" text={after} testId="copy-after" />
        </Box>
      </Box>
    </Box>
  );
}
