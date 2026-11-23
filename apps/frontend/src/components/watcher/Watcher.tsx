'use client';

import { useEffect, useId, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import Box from '@mui/material/Box';
import useMediaQuery from '@mui/material/useMediaQuery';
import { ekgAriaLabel, type EkgReading } from '@sanitarium/contracts';
import { patientShortName } from '@/lib/ekg/waveform';
import { usePrefersReducedMotion } from '@/lib/use-prefers-reduced-motion';
import { WATCHER_SHAPE, pupilOffset, watcherMood } from '@/lib/watcher/watcher-mood';

// The Watcher (design 4.3.3, 4.3.5, Req 27.3, 28.3, 28.5): a mechanical eye in a beige
// casing, drawn only with the stage colors of the `--sc-*` variables (never a state role
// color). Its mood is decorative and comes from the EKG_State and the Autopsy panel only.
// The pupil follows the pointer in `requestAnimationFrame`; under reduced motion the eye
// is static. It takes no space in the content column: fixed in the empty right gutter on
// wide screens, small in the sticky header otherwise, so it never covers text or a control.

export const WATCHER_SIZE_PX = 72;
/** Size of the Watcher in the sticky header on narrower screens. */
export const WATCHER_HEADER_SIZE_PX = 32;
/** Max width and side padding of the facility content column (FacilityShell). */
export const CONTENT_MAX_PX = 1200;
export const CONTENT_PAD_PX = 24;
/**
 * Narrowest viewport whose right gutter (outside the column plus its padding) holds the
 * 72 px eye with 8 px on each side, with room for a 17 px classic scrollbar:
 * (1360 - 17 - 1200) / 2 + 24 = 95.5 px >= 72 + 16.
 */
export const WATCHER_GUTTER_MIN_PX = 1360;
/** Id of the header slot that holds the Watcher below `WATCHER_GUTTER_MIN_PX`. */
export const WATCHER_HEADER_SLOT_ID = 'sc-header-watcher';
export const WATCHER_NOT_LOADED = 'telemetry not loaded';

const VIEW = 80;
const C = VIEW / 2;
const SCLERA = { rx: 26, ry: 18 } as const;

/** SVG ids from `useId` without characters that need escaping in `url(#...)`. */
const svgId = (raw: string): string => `watcher-${raw.replace(/[^A-Za-z0-9_-]/g, '')}-eye`;

export interface WatcherViewProps {
  /** Null while a recorded Examination of the Patient is not loaded on this page. */
  reading: EkgReading | null;
  /** Patient label, e.g. "Ledger / Transfer"; the text alternative uses its first part. */
  patientLabel: string;
  /** The Autopsy panel is open on screen: the eye closes. */
  autopsyOpen: boolean;
  reducedMotion: boolean;
  /** Rendered size in px; 72 by default. */
  size?: number;
}

/** Text alternative: "Watcher: Ledger patient: flatline recorded, no pulse". */
export function watcherAriaLabel(patientLabel: string, reading: EkgReading | null): string {
  const name = patientShortName(patientLabel);
  return reading === null
    ? `Watcher: ${name} patient: ${WATCHER_NOT_LOADED}`
    : `Watcher: ${ekgAriaLabel(name, reading)}`;
}

/** Presentational Watcher; `Watcher` adds the reduced-motion preference. */
export function WatcherView({
  reading,
  patientLabel,
  autopsyOpen,
  reducedMotion,
  size = WATCHER_SIZE_PX,
}: WatcherViewProps) {
  const mood = watcherMood(reading?.state ?? null, autopsyOpen);
  const shape = WATCHER_SHAPE[mood];
  const tracking = !reducedMotion && mood !== 'CLOSED';
  const svgRef = useRef<SVGSVGElement | null>(null);
  const pupilRef = useRef<SVGGElement | null>(null);
  const clip = svgId(useId());

  useEffect(() => {
    const pupil = pupilRef.current;
    const svg = svgRef.current;
    if (!tracking || pupil === null || svg === null) return;
    let frame: number | null = null;
    let pointer: { x: number; y: number } | null = null;
    const draw = () => {
      frame = null;
      if (pointer === null) return;
      const box = svg.getBoundingClientRect();
      const offset = pupilOffset(
        pointer.x - (box.left + box.width / 2),
        pointer.y - (box.top + box.height / 2),
        shape.reach,
      );
      pupil.setAttribute('transform', `translate(${offset.x.toFixed(2)} ${offset.y.toFixed(2)})`);
    };
    const onMove = (event: PointerEvent) => {
      pointer = { x: event.clientX, y: event.clientY };
      if (frame === null) frame = requestAnimationFrame(draw);
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      if (frame !== null) cancelAnimationFrame(frame);
      pupil.removeAttribute('transform');
    };
  }, [tracking, shape.reach]);

  return (
    <Box
      role="img"
      aria-label={watcherAriaLabel(patientLabel, reading)}
      data-testid="watcher"
      data-watcher-mood={mood}
      data-motion={tracking ? 'tracking' : 'static'}
      sx={{ width: size, height: size, flex: 'none' }}
    >
      <svg
        ref={svgRef}
        viewBox={`0 0 ${VIEW} ${VIEW}`}
        width={size}
        height={size}
        focusable="false"
        style={{ display: 'block', pointerEvents: 'none' }}
      >
        <defs>
          <clipPath id={clip}>
            <ellipse cx={C} cy={C} rx={SCLERA.rx} ry={SCLERA.ry} />
          </clipPath>
        </defs>
        {/* Beige casing with screws and a dark bezel. */}
        <rect
          x={2}
          y={2}
          width={VIEW - 4}
          height={VIEW - 4}
          rx={10}
          fill="var(--sc-casing)"
          stroke="var(--sc-casing-text)"
          strokeWidth={3}
        />
        {[
          [9, 9],
          [VIEW - 9, 9],
          [9, VIEW - 9],
          [VIEW - 9, VIEW - 9],
        ].map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r={2} fill="var(--sc-casing-text-muted)" />
        ))}
        <circle cx={C} cy={C} r={31} fill="var(--sc-casing-text)" />
        {/* The lid: the eye group is scaled vertically by the aperture. */}
        <g
          data-testid="watcher-eye"
          data-aperture={shape.aperture}
          style={{
            transform: `scaleY(${shape.aperture})`,
            transformOrigin: `${C}px ${C}px`,
            transition: reducedMotion ? 'none' : 'transform 400ms ease-in-out',
          }}
        >
          <ellipse cx={C} cy={C} rx={SCLERA.rx} ry={SCLERA.ry} fill="var(--sc-crt-glass)" />
          <g clipPath={`url(#${clip})`}>
            <g ref={pupilRef} data-testid="watcher-pupil">
              <circle
                cx={C}
                cy={C}
                r={shape.pupil + 5}
                fill="none"
                stroke="var(--sc-crt-text-muted)"
                strokeWidth={2}
              />
              <circle cx={C} cy={C} r={shape.pupil} fill="var(--sc-crt-text)" />
            </g>
          </g>
        </g>
        {mood === 'CLOSED' ? (
          <path
            data-testid="watcher-lid"
            d={`M ${C - SCLERA.rx} ${C} Q ${C} ${C + 8} ${C + SCLERA.rx} ${C}`}
            fill="none"
            stroke="var(--sc-crt-text-muted)"
            strokeWidth={3}
            strokeLinecap="round"
          />
        ) : null}
      </svg>
    </Box>
  );
}

const noSubscribe = () => () => undefined;
const headerSlot = (): HTMLElement | null => document.getElementById(WATCHER_HEADER_SLOT_ID);
const noSlot = (): HTMLElement | null => null;

/**
 * Where the Watcher sits (design 4.3.3: "fixed to a viewport corner"). It never takes
 * space in the content column. From `WATCHER_GUTTER_MIN_PX` it is fixed to the bottom of
 * the empty right gutter, centered in it; below that it sits small in the sticky header
 * next to the Sound_Toggle (portal into `WATCHER_HEADER_SLOT_ID`).
 */
export function Watcher(props: Omit<WatcherViewProps, 'reducedMotion' | 'size'>) {
  const reducedMotion = usePrefersReducedMotion();
  const wide = useMediaQuery(`(min-width: ${WATCHER_GUTTER_MIN_PX}px)`, { noSsr: true });
  // The header (and its slot) mounts before the gate opens, so the slot exists here.
  const slot = useSyncExternalStore(noSubscribe, headerSlot, noSlot);
  if (wide) {
    return (
      // `display: contents`: no box in the Room grid; the eye is fixed in the gutter.
      <Box data-watcher-anchor="" sx={{ display: 'contents' }}>
        <Box
          data-testid="watcher-dock"
          data-watcher-placement="gutter"
          sx={{
            position: 'fixed',
            zIndex: 2,
            bottom: 16,
            // Centered in the right gutter: (gutter - eye) / 2 from the viewport edge.
            right: `calc((100% - ${CONTENT_MAX_PX}px) / 4 + ${CONTENT_PAD_PX / 2 - WATCHER_SIZE_PX / 2}px)`,
          }}
        >
          <WatcherView {...props} reducedMotion={reducedMotion} />
        </Box>
      </Box>
    );
  }
  if (slot === null) return null;
  return createPortal(
    <Box data-testid="watcher-dock" data-watcher-placement="header" sx={{ flex: 'none' }}>
      <WatcherView {...props} size={WATCHER_HEADER_SIZE_PX} reducedMotion={reducedMotion} />
    </Box>,
    slot,
  );
}
