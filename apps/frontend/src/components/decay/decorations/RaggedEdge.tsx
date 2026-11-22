// Textured edges of the stain and smear graphics (task 5.10). A static fractal-noise
// displacement roughens the drawn shapes so they read as soaked ink instead of clean
// geometry. Nothing animates. Under the cut line (design 4.3.10) the filter may be removed
// and the flat shapes stay.

/** `<filter>` for an SVG `<defs>`; apply it with `filter="url(#id)"`. */
export function RaggedEdge({ id, scale = 2 }: { id: string; scale?: number }) {
  return (
    <filter id={id} x="-20%" y="-20%" width="140%" height="140%">
      <feTurbulence
        type="fractalNoise"
        baseFrequency="0.8"
        numOctaves={2}
        seed={7}
        result="noise"
      />
      <feDisplacementMap in="SourceGraphic" in2="noise" scale={scale} />
    </filter>
  );
}
