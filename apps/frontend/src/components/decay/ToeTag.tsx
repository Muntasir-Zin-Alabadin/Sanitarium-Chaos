import Box from '@mui/material/Box';
import type { EkgState } from '@sanitarium/contracts';
import { decorProps, decorStyle } from './decorations/decor';

export const TOE_TAG_TEXT = 'FLATLINE RECORDED';

/**
 * Manila toe tag on a Patient card (design 4.3.8.2, Req 27.19), shown only while the
 * Patient's EKG_State is FLATLINE. The text "FLATLINE RECORDED" (`tagText` on `tag`) stays
 * exposed; the string hole and the string are hidden graphics.
 */
export function ToeTag({ ekgState }: { ekgState: EkgState | null }) {
  if (ekgState !== 'FLATLINE') return null;
  return (
    <Box
      component="span"
      data-testid="toe-tag"
      sx={{
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        maxWidth: '100%',
        bgcolor: 'var(--sc-tag)',
        color: 'var(--sc-tag-text)',
        pl: '26px',
        pr: 1.25,
        py: 0.5,
        clipPath: 'polygon(12px 0, 100% 0, 100% 100%, 12px 100%, 0 50%)',
        fontWeight: 700,
        fontSize: 14,
        letterSpacing: '0.06em',
        textTransform: 'uppercase',
        overflowWrap: 'anywhere',
      }}
    >
      <svg
        {...decorProps}
        data-decor="toe-tag-string"
        width="22"
        height="14"
        viewBox="0 0 22 14"
        style={{ ...decorStyle, position: 'absolute', left: 2, top: '50%', marginTop: -7 }}
      >
        {/* Textured (task 5.10): a reinforcement ring around the string hole. */}
        <circle
          cx="12"
          cy="7"
          r="5"
          fill="none"
          stroke="var(--sc-casing-text-muted)"
          strokeWidth="1"
          opacity="0.6"
        />
        <circle cx="12" cy="7" r="3" fill="var(--sc-casing-text-muted)" />
        <path
          d="M 12 7 q -6 -6 -12 -2"
          stroke="var(--sc-casing-text-muted)"
          strokeWidth="1"
          fill="none"
        />
      </svg>
      {TOE_TAG_TEXT}
    </Box>
  );
}
