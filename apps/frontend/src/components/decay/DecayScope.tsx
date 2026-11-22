'use client';

import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import Box, { type BoxProps } from '@mui/material/Box';
import { ThemeProvider } from '@mui/material/styles';
import type { DecayStage } from '@sanitarium/contracts';
import { trackStage, type StageTrack } from '@/lib/decay/stage-announcement';
import { appStore } from '@/state/store';
import { stageCssVars, stageTheme } from '@/theme/theme';
import { StageSignPlate } from './StageSignPlate';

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
  children,
  className,
  style,
  sx,
  ...rest
}: DecayScopeProps) {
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
        {...rest}
        className={className === undefined ? 'sc-room' : `sc-room ${className}`}
        style={{ ...(stageCssVars(stage) as CSSProperties), ...style }}
        sx={[
          {
            bgcolor: 'var(--sc-room)',
            position: 'relative',
            display: 'grid',
            gap: 2,
            gridTemplateColumns: 'minmax(0, 1fr)',
            p: { xs: 1, sm: 2 },
          },
          ...(Array.isArray(sx) ? sx : [sx]),
        ]}
      >
        <StageSignPlate scope={scope} stage={stage} reset={reset} />
        {children}
      </Box>
    </ThemeProvider>
  );
}
