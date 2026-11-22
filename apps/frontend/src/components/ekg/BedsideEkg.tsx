'use client';

import { useId, useMemo, useRef } from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import {
  LEADS_NOT_CONNECTED,
  NO_PULSE,
  ekgAriaLabel,
  type EkgReading,
  type EkgState,
} from '@sanitarium/contracts';
import { RATE_TAG, buildBeatStrip } from '@/lib/ekg/beat-strip';
import { pathData, tracePoints, yAt } from '@/lib/ekg/trace-path';
import { EKG_VIEWBOX, gridLines, patientShortName, type EkgVariant } from '@/lib/ekg/waveform';
import { usePrefersReducedMotion } from '@/lib/use-prefers-reduced-motion';
import { CrtGlass, useStageInfo } from '@/components/surfaces/Surfaces';
import { DECORATIVE_COLORS, type StageColors } from '@/theme/stage-color-sets';
import { penFrame, usePenLoop } from './use-pen-loop';
import './bedside-ekg.css';

// Bedside EKG (design 4.3.5.1, Req 29.4, 29.11 to 29.18, 28.3, 28.5, 28.7). A pen trace on
// CRT glass, drawn from the beat strip of the recorded results only. The CRT container is
// role="img" with the state as its text alternative; the visible texts sit outside that
// element. Changes are announced only by the Status_Area live region, never here.

/** Shown when the Patient has a recorded Examination that this page has not loaded yet. */
export const TELEMETRY_NOT_LOADED = 'TELEMETRY NOT LOADED';
export const HISTORY_LABEL = 'PRIOR FLATLINE (RECORDED)';

const GRID_CELL = { mini: 12, large: 20 } as const;
const STROKE_WIDTH = { mini: 2, large: 2.5 } as const;
const HEIGHT_PX = { mini: 48, large: 140 } as const;
const PEN_RADIUS = { mini: 2.5, large: 3.5 } as const;
const HISTORY_VIEWBOX = { width: 120, height: 32 } as const;

// Role colors are declared only on `crtGlass` (design 4.3.6).
function strokeFor(state: EkgState | null, c: StageColors): string {
  switch (state) {
    case 'FLATLINE':
      return c.flatline;
    case 'ADVERSE':
      return c.adverse;
    case 'RECOVERED':
    case 'STABLE':
      return c.healthy;
    case 'IDLE':
    case null:
      return c.crtTextMuted;
  }
}

/** SVG ids from `useId` without characters that need escaping in `url(#...)`. */
const svgId = (raw: string, part: string): string =>
  `ekg-${raw.replace(/[^A-Za-z0-9_-]/g, '')}-${part}`;

function Grid({ width, height, cell }: { width: number; height: number; cell: number }) {
  const grid = gridLines(width, height, cell);
  return (
    <g aria-hidden="true" stroke={DECORATIVE_COLORS.crtGrid} strokeWidth={1}>
      {grid.x.map((x) => (
        <line key={`x${x}`} x1={x} y1={0} x2={x} y2={height} vectorEffect="non-scaling-stroke" />
      ))}
      {grid.y.map((y) => (
        <line key={`y${y}`} x1={0} y1={y} x2={width} y2={y} vectorEffect="non-scaling-stroke" />
      ))}
    </g>
  );
}

export interface BedsideEkgViewProps {
  /** Null while a recorded Examination of the Patient is not loaded on this page. */
  reading: EkgReading | null;
  /** Patient label, e.g. "Ledger / Transfer"; the text alternative uses its first part. */
  patientLabel: string;
  variant: EkgVariant;
  reducedMotion: boolean;
  /** `performance.now()` time of the loop start, shared with the beep scheduler (4.3.7). */
  loopStart?: number;
}

/** Presentational bedside monitor; `BedsideEkg` adds the reduced-motion preference. */
export function BedsideEkgView({
  reading,
  patientLabel,
  variant,
  reducedMotion,
  loopStart,
}: BedsideEkgViewProps) {
  const { width, height } = EKG_VIEWBOX[variant];
  const c = useStageInfo().colors;
  const name = patientShortName(patientLabel);
  const state = reading?.state ?? null;
  const strip = useMemo(() => (reading === null ? null : buildBeatStrip(reading)), [reading]);
  const points = useMemo(
    () => (strip === null ? [] : tracePoints(strip.slots, width, height)),
    [strip, width, height],
  );
  const d = pathData(points);
  const drawn = d !== '';
  const moving = drawn && !reducedMotion && (strip?.loopMs ?? 0) > 0;
  const stroke = strokeFor(state, c);
  const penY = useMemo(() => (x: number) => yAt(points, x), [points]);

  const currentRef = useRef<SVGRectElement | null>(null);
  const previousRef = useRef<SVGRectElement | null>(null);
  const penRef = useRef<SVGCircleElement | null>(null);
  usePenLoop(
    { enabled: moving, loopMs: strip?.loopMs ?? 0, width, yAt: penY, loopStart },
    { current: currentRef, previous: previousRef, pen: penRef },
  );

  const rawId = useId();
  const currentClip = svgId(rawId, 'current');
  const previousClip = svgId(rawId, 'previous');
  const start = penFrame(0, strip?.loopMs ?? 0, width);

  const label =
    reading === null
      ? `${name} patient: ${TELEMETRY_NOT_LOADED.toLowerCase()}`
      : ekgAriaLabel(name, reading);
  const stateAttr = reading === null ? 'NOT_LOADED' : (reading.note ?? reading.state);
  const large = variant === 'large';
  const history = large && state === 'RECOVERED' ? (strip?.history ?? null) : null;
  const historyD =
    history === null
      ? ''
      : pathData(tracePoints(history, HISTORY_VIEWBOX.width, HISTORY_VIEWBOX.height));

  return (
    <CrtGlass
      data-testid="bedside-ekg"
      data-variant={variant}
      data-ekg-state={stateAttr}
      data-rhythm={strip?.rhythm ?? 'NONE'}
      data-motion={moving ? 'pen' : 'static'}
      sx={{ display: 'grid', gap: 0.5, minWidth: 0, p: 0.5 }}
    >
      <Box
        role="img"
        aria-label={label}
        data-testid="bedside-ekg-screen"
        sx={{ position: 'relative', bgcolor: c.crtGlass, overflow: 'hidden' }}
      >
        <svg
          viewBox={`0 0 ${width} ${height}`}
          width="100%"
          height={HEIGHT_PX[variant]}
          preserveAspectRatio="none"
          focusable="false"
          style={{ display: 'block' }}
        >
          <Grid width={width} height={height} cell={GRID_CELL[variant]} />
          {drawn && moving ? (
            <>
              <defs>
                <clipPath id={currentClip}>
                  <rect ref={currentRef} x={0} y={0} width={start.currentWidth} height={height} />
                </clipPath>
                <clipPath id={previousClip}>
                  <rect
                    ref={previousRef}
                    x={start.previousX}
                    y={0}
                    width={start.previousWidth}
                    height={height}
                  />
                </clipPath>
              </defs>
              {[currentClip, previousClip].map((clip) => (
                <path
                  key={clip}
                  data-testid="ekg-trace"
                  d={d}
                  clipPath={`url(#${clip})`}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={STROKE_WIDTH[variant]}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              <circle
                ref={penRef}
                data-testid="ekg-pen"
                cx={start.penX}
                cy={yAt(points, start.penX)}
                r={PEN_RADIUS[variant]}
                fill={c.crtText}
              />
            </>
          ) : null}
          {drawn && !moving ? (
            <path
              data-testid="ekg-trace"
              d={d}
              fill="none"
              stroke={stroke}
              strokeWidth={STROKE_WIDTH[variant]}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          ) : null}
        </svg>
      </Box>
      <Box
        data-testid="bedside-ekg-texts"
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'baseline',
          columnGap: 1.5,
          rowGap: 0.25,
          px: 0.5,
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        <Typography
          variant="body2"
          data-testid="ekg-text"
          sx={{ fontWeight: 600, color: stroke, overflowWrap: 'anywhere' }}
        >
          {reading?.text ?? TELEMETRY_NOT_LOADED}
        </Typography>
        {state === 'IDLE' ? (
          <Typography
            variant="body2"
            data-testid="ekg-leads"
            sx={{ fontWeight: 600, color: c.crtTextMuted, letterSpacing: '0.08em' }}
          >
            {LEADS_NOT_CONNECTED}
          </Typography>
        ) : null}
        {state === 'FLATLINE' ? (
          <Typography
            variant={large ? 'h6' : 'body2'}
            component="span"
            data-testid="ekg-no-pulse"
            className={reducedMotion ? undefined : 'sc-no-pulse-glow'}
            style={{ ['--sc-ekg-glow' as string]: c.flatline }}
            sx={{ fontWeight: 700, color: c.flatline, letterSpacing: '0.12em' }}
          >
            {NO_PULSE}
          </Typography>
        ) : null}
        {large && strip?.rateLabel ? (
          <Typography variant="caption" data-testid="ekg-rate" sx={{ color: c.crtTextMuted }}>
            {strip.rateLabel} <span data-testid="ekg-rate-tag">({RATE_TAG})</span>
          </Typography>
        ) : null}
      </Box>
      {history !== null ? (
        <Box
          data-testid="ekg-history"
          sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 0.5, minWidth: 0 }}
        >
          <svg
            aria-hidden="true"
            focusable="false"
            viewBox={`0 0 ${HISTORY_VIEWBOX.width} ${HISTORY_VIEWBOX.height}`}
            width={HISTORY_VIEWBOX.width}
            height={HISTORY_VIEWBOX.height}
            style={{ display: 'block', flex: 'none' }}
          >
            <path
              d={historyD}
              fill="none"
              stroke={c.flatline}
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <Typography variant="caption" sx={{ fontWeight: 600, color: c.crtTextMuted }}>
            {HISTORY_LABEL}
          </Typography>
        </Box>
      ) : null}
    </CrtGlass>
  );
}

/** Bedside EKG; a static trace when the user prefers reduced motion (Req 28.3, 29.18). */
export function BedsideEkg(props: Omit<BedsideEkgViewProps, 'reducedMotion'>) {
  const reducedMotion = usePrefersReducedMotion();
  return <BedsideEkgView {...props} reducedMotion={reducedMotion} />;
}
