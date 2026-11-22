'use client';

import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { LazyMotion, domAnimation, m } from 'framer-motion';
import { ekgAriaLabel, type EkgReading, type EkgState } from '@sanitarium/contracts';
import {
  EKG_VIEWBOX,
  gridLines,
  patientShortName,
  waveformPath,
  type EkgVariant,
} from '@/lib/ekg/waveform';
import { usePrefersReducedMotion } from '@/lib/use-prefers-reduced-motion';
import { CrtGlass, useStageInfo } from '@/components/surfaces/Surfaces';
import { DECORATIVE_COLORS, type StageColors } from '@/theme/stage-color-sets';

// EKG monitor (design 4.3.5, Req 27.3, 27.5, 28.3, 28.5, 29.1 to 29.4). It draws only the
// waveform points of `deriveEkgState`; with no recorded telemetry it draws no line and no
// motion. The text alternative states the Patient state; state changes are announced by the
// app's single polite live region (Status_Area announcer), never by this component.

/** Shown when the Patient has a recorded Examination that this page has not loaded yet. */
export const TELEMETRY_NOT_LOADED = 'TELEMETRY NOT LOADED';

/** Sweep period in seconds: one pass per 4 s, far below 1 Hz. */
export const SWEEP_SECONDS = 4;

const GRID_CELL = { mini: 12, large: 20 } as const;
const STROKE_WIDTH = { mini: 2, large: 2.5 } as const;
const HEIGHT_PX = { mini: 48, large: 140 } as const;

// Role colors are declared only on `crtGlass`, so the whole monitor (trace and state text)
// sits inside one inset CRT glass (design 4.3.6).
function strokeFor(state: EkgState, c: StageColors): string {
  switch (state) {
    case 'FLATLINE':
      return c.flatline;
    case 'ADVERSE':
      return c.adverse;
    case 'RECOVERED':
    case 'STABLE':
      return c.healthy;
    case 'IDLE':
      return c.crtTextMuted;
  }
}

export interface EkgMonitorViewProps {
  /** Null while a recorded Examination of the Patient is not loaded on this page. */
  reading: EkgReading | null;
  /** Patient label, e.g. "Ledger / Transfer"; the text alternative uses its first part. */
  patientLabel: string;
  variant: EkgVariant;
  reducedMotion: boolean;
  /** Visible state text below the drawing; off where a telemetry line is already shown. */
  showText?: boolean;
}

/** Presentational monitor; `EkgMonitor` adds the reduced-motion preference. */
export function EkgMonitorView({
  reading,
  patientLabel,
  variant,
  reducedMotion,
  showText = true,
}: EkgMonitorViewProps) {
  const { width, height } = EKG_VIEWBOX[variant];
  const name = patientShortName(patientLabel);
  const text = reading?.text ?? TELEMETRY_NOT_LOADED;
  const label =
    reading === null
      ? `${name} patient: ${TELEMETRY_NOT_LOADED.toLowerCase()}`
      : ekgAriaLabel(name, reading);
  const path = reading === null ? '' : waveformPath(reading.waveform, width, height);
  const drawn = path !== '';
  const sweeping = drawn && !reducedMotion;
  const c = useStageInfo().colors;
  const stroke = reading === null ? c.crtTextMuted : strokeFor(reading.state, c);
  const grid = gridLines(width, height, GRID_CELL[variant]);
  const stateAttr = reading === null ? 'NOT_LOADED' : (reading.note ?? reading.state);

  return (
    <CrtGlass sx={{ display: 'grid', gap: 0.5, minWidth: 0, p: 0.5 }}>
      <Box
        role="img"
        aria-label={label}
        data-testid="ekg-monitor"
        data-variant={variant}
        data-ekg-state={stateAttr}
        data-motion={sweeping ? 'sweep' : 'static'}
        sx={{
          position: 'relative',
          bgcolor: c.crtGlass,
          overflow: 'hidden',
        }}
      >
        <svg
          viewBox={`0 0 ${width} ${height}`}
          width="100%"
          height={HEIGHT_PX[variant]}
          preserveAspectRatio="none"
          focusable="false"
          style={{ display: 'block' }}
        >
          <g aria-hidden="true" stroke={DECORATIVE_COLORS.crtGrid} strokeWidth={1}>
            {grid.x.map((x) => (
              <line
                key={`x${x}`}
                x1={x}
                y1={0}
                x2={x}
                y2={height}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {grid.y.map((y) => (
              <line
                key={`y${y}`}
                x1={0}
                y1={y}
                x2={width}
                y2={y}
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </g>
          {drawn ? (
            <path
              d={path}
              fill="none"
              stroke={stroke}
              strokeWidth={STROKE_WIDTH[variant]}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          ) : null}
          {sweeping ? (
            <LazyMotion features={domAnimation} strict>
              <m.rect
                data-testid="ekg-sweep"
                y={0}
                width={width * 0.03}
                height={height}
                fill={stroke}
                opacity={0.18}
                initial={{ x: 0 }}
                animate={{ x: width }}
                transition={{ duration: SWEEP_SECONDS, ease: 'linear', repeat: Infinity }}
              />
            </LazyMotion>
          ) : null}
        </svg>
        {drawn ? null : (
          // Explicit idle label (Req 29.4) on a glass-colored backing, so the grid never
          // passes under the text. The role="img" label already carries the state.
          <Typography
            aria-hidden="true"
            variant="caption"
            data-testid="ekg-idle-label"
            sx={{
              position: 'absolute',
              top: '50%',
              left: '50%',
              transform: 'translate(-50%, -50%)',
              px: 1,
              bgcolor: c.crtGlass,
              color: c.crtTextMuted,
              fontWeight: 600,
              letterSpacing: '0.08em',
              whiteSpace: 'nowrap',
            }}
          >
            {reading === null ? 'NOT LOADED' : 'IDLE'}
          </Typography>
        )}
      </Box>
      {showText ? (
        <Typography
          variant="body2"
          data-testid="ekg-text"
          sx={{ fontWeight: 600, color: stroke, overflowWrap: 'anywhere', px: 0.5 }}
        >
          Telemetry: {text}
        </Typography>
      ) : null}
    </CrtGlass>
  );
}

/** EKG monitor; a static drawing when the user prefers reduced motion (Req 28.3). */
export function EkgMonitor(props: Omit<EkgMonitorViewProps, 'reducedMotion'>) {
  const reducedMotion = usePrefersReducedMotion();
  return <EkgMonitorView {...props} reducedMotion={reducedMotion} />;
}
