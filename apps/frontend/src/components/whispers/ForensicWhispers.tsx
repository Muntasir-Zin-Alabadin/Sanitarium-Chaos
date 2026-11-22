'use client';

import { useMemo } from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { WHISPER_TAG_TEXT, deriveWhispers, type WhisperInput } from '@sanitarium/contracts';
import { CrtGlass, useStageInfo } from '@/components/surfaces/Surfaces';

// Forensic whispers (design 4.3.3, 4.3.4, Req 27.3, 29.5): CRT text lines built by
// `deriveWhispers` from the recorded findings only. Each line shows its tag: "from
// findings" for a finding template, "atmosphere" for the decorative ambient line. Names
// come from recorded TestCases and are rendered as text nodes only (Req 16.5).

export const WHISPERS_HEADING = 'Forensic whispers';

export function ForensicWhispers(input: WhisperInput) {
  const c = useStageInfo().colors;
  const { findings, testCases, currentResetEpoch } = input;
  const whispers = useMemo(
    () => deriveWhispers({ findings, testCases, currentResetEpoch }),
    [findings, testCases, currentResetEpoch],
  );
  return (
    <CrtGlass
      component="section"
      aria-labelledby="whispers-heading"
      data-testid="forensic-whispers"
      sx={{ p: 1.5, display: 'grid', gap: 0.75, minWidth: 0 }}
    >
      <Typography
        variant="subtitle2"
        component="h3"
        id="whispers-heading"
        sx={{ color: c.crtText, letterSpacing: '0.08em', textTransform: 'uppercase' }}
      >
        {WHISPERS_HEADING}
      </Typography>
      <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none', display: 'grid', gap: 0.5 }}>
        {whispers.map((w) => (
          <Typography
            component="li"
            variant="body2"
            key={w.key}
            data-testid="whisper"
            data-whisper-tag={w.tag}
            data-finding-id={w.findingId ?? undefined}
            sx={{
              color: w.tag === 'ATMOSPHERE' ? c.crtTextMuted : c.crtText,
              fontStyle: w.tag === 'ATMOSPHERE' ? 'italic' : 'normal',
              fontVariantNumeric: 'tabular-nums',
              overflowWrap: 'anywhere',
            }}
          >
            {w.text}{' '}
            <Box component="span" data-testid="whisper-tag" sx={{ color: c.crtTextMuted }}>
              ({WHISPER_TAG_TEXT[w.tag]})
            </Box>
          </Typography>
        ))}
      </Box>
    </CrtGlass>
  );
}
