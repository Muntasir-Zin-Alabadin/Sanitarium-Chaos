'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import Box, { type BoxProps } from '@mui/material/Box';
import { ThemeProvider } from '@mui/material/styles';
import type { DecayStage } from '@sanitarium/contracts';
import { DARKENING_MAX_MS, decideDarkening } from '@/lib/decay/darkening';
import { trackStage, type StageTrack } from '@/lib/decay/stage-announcement';
import { usePrefersReducedMotion } from '@/lib/use-prefers-reduced-motion';
import { appStore, useAppStore } from '@/state/store';
import { stageCssVars, stageTheme } from '@/theme/theme';
import { RoomDecor } from './decorations/SurfaceDecor';
import { StageSignPlate } from './StageSignPlate';
import './decay-motion.css';

/** Class of the 2 s DARK crossfade (decay-motion.css). */
export const DARKENING_CLASS = 'sc-darkening';

export interface DecayScopeProps extends Omit<BoxProps, 'children'> {
  readonly scope: 'room' | 'ward';
  readonly stage: DecayStage;
  /** Label of the open Patient (Room only), for the stage announcement. */
  readonly patientLabel?: string;
  /** View key for change tracking: the Patient id, or 'ward'. */
  readonly viewKey: string;
  /** This scope is the view on screen: it drives the header stage and announces changes. */
  readonly isView: boolean;
  /**
   * The recorded telemetry this stage reads is loaded. Until then the scope renders the
   * stage but neither tracks nor announces it.
   */
  readonly settled?: boolean;
  /** Effective reset (Room reading is the IDLE reset variant). */
  readonly reset?: boolean;
  /** Draw the stage sign plate at the top (the Room places it with its bedside EKG). */
  readonly signPlate?: boolean;
  readonly children?: ReactNode;
}

/**
 * Stage scope of the Room or the Admissions ward (design 4.3.8.1): sets
 * `data-decay-stage`, the `--sc-*` variables and the nested stage theme, draws the room
 * surface (`.sc-room`) and shows the stage sign plate at the top. A stage change of the
 * view on screen is announced once through the Status_Area's live region.
 */
export function DecayScope({
  scope,
  stage,
  patientLabel,
  viewKey,
  isView,
  settled = true,
  reset = false,
  signPlate = true,
  children,
  className,
  style,
  sx,
  ...rest
}: DecayScopeProps) {
  const reducedMotion = usePrefersReducedMotion();
  const pending = useAppStore((s) => s.flatlines.pendingDarkening);
  // The stage rendered before (the Room's stage before a response) and the darkening run
  // it started. Derived during render, so the class and the DARK variables land together
  // and the browser crossfades `room`, `casing` and `paper` from the previous colors.
  const [held, setHeld] = useState<{ stage: DecayStage; darkeningSeq: number | null }>(() => ({
    stage,
    darkeningSeq: null,
  }));
  const decision = decideDarkening({
    scope,
    viewKey,
    pending,
    previousStage: held.stage,
    stage,
    reducedMotion,
  });
  if (held.stage !== stage) {
    setHeld({
      stage,
      darkeningSeq: decision.darken && pending !== null ? pending.responseSeq : null,
    });
  }
  const darkeningSeq = held.stage === stage ? held.darkeningSeq : null;
  const consumeSeq = decision.consume && pending !== null ? pending.responseSeq : null;
  useEffect(() => {
    if (consumeSeq !== null) appStore.getState().consumeDarkening(consumeSeq);
  }, [consumeSeq]);
  const endDarkening = useCallback(
    () => setHeld((h) => (h.darkeningSeq === null ? h : { ...h, darkeningSeq: null })),
    [],
  );
  useEffect(() => {
    if (darkeningSeq === null) return;
    const timer = setTimeout(endDarkening, DARKENING_MAX_MS);
    return () => clearTimeout(timer);
  }, [darkeningSeq, endDarkening]);
  const darkening = darkeningSeq !== null && !reducedMotion;

  const track = useRef<StageTrack | null>(null);
  useEffect(() => {
    if (!isView || !settled) {
      track.current = null;
      return;
    }
    const state = appStore.getState();
    state.setViewStage(stage);
    const result = trackStage(track.current, { key: viewKey, stage }, patientLabel ?? null);
    track.current = result.track;
    if (result.announcement !== null) state.announce(result.announcement);
  }, [isView, settled, stage, viewKey, patientLabel]);

  return (
    <ThemeProvider theme={stageTheme(stage)}>
      <Box
        data-decay-stage={stage}
        data-decay-scope={scope}
        data-motion={reducedMotion ? 'reduced' : 'full'}
        {...rest}
        className={['sc-room', darkening ? DARKENING_CLASS : null, className]
          .filter((c) => c !== null && c !== undefined)
          .join(' ')}
        onTransitionEnd={(event) => {
          rest.onTransitionEnd?.(event);
          if (event.target === event.currentTarget && event.propertyName === 'background-color') {
            endDarkening();
          }
        }}
        style={{ ...(stageCssVars(stage) as CSSProperties), ...style }}
        sx={[
          {
            bgcolor: 'var(--sc-room)',
            position: 'relative',
            display: 'grid',
            gap: 2,
            gridTemplateColumns: 'minmax(0, 1fr)',
            p: { xs: 1, sm: 2 },
            // Content stacks above the room-layer decorations (design 4.3.8.2).
            '& > :not([data-decor])': { position: 'relative', zIndex: 1 },
          },
          ...(Array.isArray(sx) ? sx : [sx]),
        ]}
      >
        <RoomDecor />
        {signPlate ? <StageSignPlate scope={scope} stage={stage} reset={reset} /> : null}
        {children}
      </Box>
    </ThemeProvider>
  );
}
