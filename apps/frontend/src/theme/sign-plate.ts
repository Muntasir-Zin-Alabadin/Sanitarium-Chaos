// Casing sign plate for ward signs, h1 to h3 (design 4.3.6): `casingText` lettering on
// `casing` with a `keyEdge` rim. Plain styles (no client code), so server pages use it too.
export const signPlateSx = {
  display: 'inline-block',
  justifySelf: 'start',
  maxWidth: '100%',
  px: 1.5,
  py: 0.5,
  bgcolor: 'var(--sc-casing)',
  color: 'var(--sc-casing-text)',
  border: '2px solid var(--sc-key-edge)',
  borderRadius: 0.5,
  textTransform: 'uppercase',
  letterSpacing: '0.06em',
  fontWeight: 700,
  overflowWrap: 'anywhere',
} as const;
