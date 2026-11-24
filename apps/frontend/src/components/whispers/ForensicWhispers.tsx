'use client';

import { useMemo } from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { deriveWhispers, type WhisperInput, type WhisperTag } from '@sanitarium/contracts';
import { ChartPaper } from '@/components/surfaces/Surfaces';
import { DECORATIVE_COLORS } from '@/theme/stage-color-sets';

// Forensic whispers (design 4.3.3, 4.3.4, Req 27.3, 29.5), presented as the night nurse's
// log: a margin note on chart paper beside the Patient chart (under the EKG on narrow
// screens). Each line is built by `deriveWhispers` from the recorded findings only and
// written as a chart note in ink, with a prefix stamp naming its tag: "FROM FINDINGS" for
// a finding template, "ATMOSPHERE" for the decorative ambient line. Names come from
// recorded TestCases and are rendered as text nodes only (Req 16.5).

export const WHISPERS_HEADING = "NIGHT NURSE'S LOG";

/** Prefix stamp text of each kind of log line. */
export const WHISPER_STAMP_TEXT: Readonly<Record<WhisperTag, string>> = {
  FROM_FINDINGS: 'FROM FINDINGS',
  ATMOSPHERE: 'ATMOSPHERE',
};

/**
 * Handwriting-style faces that ship with common systems; no web font is downloaded (CSP).
 * The generic `cursive` family is the last fallback.
 */
export const NURSE_HAND_FONT =
  '"Segoe Print", "Bradley Hand", "Noteworthy", "Chalkboard SE", "Comic Sans MS", cursive';

/** Left offset of the decorative margin rule; the text starts to its right. */
const MARGIN_RULE_PX = 10;

export function ForensicWhispers(input: WhisperInput) {
  const { findings, testCases, currentResetEpoch } = input;
  const whispers = useMemo(
    () => deriveWhispers({ findings, testCases, currentResetEpoch }),
    [findings, testCases, currentResetEpoch],
  );
  return (
    <ChartPaper
      component="section"
      aria-labelledby="whispers-heading"
      data-testid="forensic-whispers"
      sx={{
        position: 'relative',
        p: 1.5,
        pl: `${MARGIN_RULE_PX + 14}px`,
        display: 'grid',
        gap: 1,
        alignContent: 'start',
        minWidth: 0,
        // Decorative margin rule in the left paper margin; no text sits on it.
        '&::before': {
          content: '""',
          position: 'absolute',
          top: 0,
          bottom: 0,
          left: MARGIN_RULE_PX,
          width: '2px',
          bgcolor: DECORATIVE_COLORS.badge,
          opacity: 0.35,
          pointerEvents: 'none',
        },
      }}
    >
      <Typography
        variant="subtitle2"
        component="h3"
        id="whispers-heading"
        sx={{ color: 'text.primary', fontWeight: 700, letterSpacing: '0.08em' }}
      >
        {WHISPERS_HEADING}
      </Typography>
      <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none', display: 'grid', gap: 1 }}>
        {whispers.map((w) => (
          <Box
            component="li"
            key={w.key}
            data-testid="whisper"
            data-whisper-tag={w.tag}
            data-finding-id={w.findingId ?? undefined}
            sx={{ display: 'grid', gap: 0.25, justifyItems: 'start', minWidth: 0 }}
          >
            <Box
              component="span"
              data-testid="whisper-tag"
              sx={{
                display: 'inline-block',
                px: 0.75,
                border: '2px solid',
                borderColor: w.tag === 'FROM_FINDINGS' ? 'var(--sc-stamp-ink)' : 'text.secondary',
                borderRadius: 0.5,
                color: w.tag === 'FROM_FINDINGS' ? 'var(--sc-stamp-ink)' : 'text.secondary',
                fontSize: 14,
                lineHeight: 1.4,
                fontWeight: 700,
                letterSpacing: '0.06em',
                textTransform: 'uppercase',
              }}
            >
              {WHISPER_STAMP_TEXT[w.tag]}
            </Box>{' '}
            <Typography
              component="span"
              variant="body1"
              sx={{
                color: w.tag === 'ATMOSPHERE' ? 'text.secondary' : 'text.primary',
                fontFamily: NURSE_HAND_FONT,
                lineHeight: 1.5,
                fontVariantNumeric: 'tabular-nums',
                overflowWrap: 'anywhere',
              }}
            >
              {w.text}
            </Typography>
          </Box>
        ))}
      </Box>
    </ChartPaper>
  );
}
