import Box from '@mui/material/Box';
import type { EkgState } from '@sanitarium/contracts';
import { decorProps, decorStyle } from './decorations/decor';

export const TOE_TAG_TEXT = 'FLATLINE RECORDED';

/** Thickness of the hanging tag; it fits the 16 px gutter right of a Patient card. */
export const TOE_TAG_WIDTH_PX = 14;

/**
 * Manila toe tag on a Patient card (design 4.3.8.2, Req 27.19), shown only while the
 * Patient's EKG_State is FLATLINE. A small vertical tag that hangs off the card's right
 * edge into the gutter (absolutely positioned, out of the content flow), so it covers no
 * text or control and does not repeat the chart stamp in the content area. The parent card
 * must be `position: relative`. The text "FLATLINE RECORDED" (`tagText` on `tag`) stays
 * exposed; the string hole is a hidden graphic.
 */
export function ToeTag({ ekgState }: { ekgState: EkgState | null }) {
  if (ekgState !== 'FLATLINE') return null;
  return (
    <Box
      component="span"
      data-testid="toe-tag"
      sx={{
        position: 'absolute',
        top: 24,
        // Outside the card's 1 px border, inside the 16 px gutter.
        left: 'calc(100% + 1px)',
        width: TOE_TAG_WIDTH_PX,
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: '3px',
        pt: '4px',
        pb: '6px',
        bgcolor: 'var(--sc-tag)',
        color: 'var(--sc-tag-text)',
        borderRadius: '0 3px 3px 0',
        fontWeight: 700,
        fontSize: 10,
        lineHeight: `${TOE_TAG_WIDTH_PX}px`,
        letterSpacing: '0.08em',
        textTransform: 'uppercase',
        whiteSpace: 'nowrap',
      }}
    >
      <svg
        {...decorProps}
        data-decor="toe-tag-string"
        width="7"
        height="7"
        viewBox="0 0 8 8"
        style={{ ...decorStyle, display: 'block', flex: 'none' }}
      >
        <circle cx="4" cy="4" r="2.5" fill="var(--sc-casing-text-muted)" />
      </svg>
      <Box component="span" sx={{ writingMode: 'vertical-rl' }}>
        {TOE_TAG_TEXT}
      </Box>
    </Box>
  );
}
