import Typography from '@mui/material/Typography';
import type { EkgState, FailureClass } from '@sanitarium/contracts';

/** Patient-level stamp text, only while the EKG_State is FLATLINE. */
export const PATIENT_FLATLINE_STAMP = 'FLATLINE RECORDED';

/** Finding-chart stamp per recorded Failure_Class; VALID_REJECTION gets none (Req 27.19). */
export const FINDING_STAMP_TEXT: Readonly<Record<FailureClass, string | null>> = {
  UNEXPECTED_CRASH: 'UNHANDLED SERVER ERROR OBSERVED',
  POTENTIAL_SECURITY_ISSUE: 'POTENTIAL SECURITY ISSUE',
  IMPROPER_VALIDATION: 'IMPROPER VALIDATION',
  SUSPICIOUS_ACCEPTANCE: 'SUSPICIOUS ACCEPTANCE',
  VALID_REJECTION: null,
};

/** Rotation of every stamp, within the 4 degree limit. */
export const STAMP_ROTATION_DEG = -3;

/**
 * Red-ink stamp on chart paper (design 4.3.8.2): `stampInk` text and a 2 px `stampInk`
 * border, 14 px bold uppercase, rotated 3 degrees, in the chart header band. The text is
 * exposed to assistive technology.
 */
export function Stamp({ text }: { text: string }) {
  return (
    <Typography
      component="p"
      data-testid="stamp"
      sx={{
        display: 'inline-block',
        justifySelf: 'start',
        alignSelf: 'start',
        maxWidth: '100%',
        m: 0,
        px: 1,
        py: 0.25,
        color: 'var(--sc-stamp-ink)',
        border: '2px solid var(--sc-stamp-ink)',
        borderRadius: 0.5,
        fontSize: 14,
        lineHeight: 1.4,
        fontWeight: 700,
        letterSpacing: '0.06em',
        textTransform: 'uppercase',
        transform: `rotate(${STAMP_ROTATION_DEG}deg)`,
        transformOrigin: 'left center',
        overflowWrap: 'break-word',
        wordBreak: 'normal',
        hyphens: 'none',
      }}
    >
      {text}
    </Typography>
  );
}

/** "FLATLINE RECORDED" on the Patient chart header band, only while FLATLINE. */
export function PatientStamp({ ekgState }: { ekgState: EkgState | null }) {
  return ekgState === 'FLATLINE' ? <Stamp text={PATIENT_FLATLINE_STAMP} /> : null;
}

/** The finding's stamp naming only its recorded Failure_Class; none for VALID_REJECTION. */
export function FindingStamp({ failureClass }: { failureClass: FailureClass }) {
  const text = FINDING_STAMP_TEXT[failureClass];
  return text === null ? null : <Stamp text={text} />;
}
