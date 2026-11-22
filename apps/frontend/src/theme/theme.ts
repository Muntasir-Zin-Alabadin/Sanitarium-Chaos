import { createTheme, type Theme } from '@mui/material/styles';
import type { DecayStage } from '@sanitarium/contracts';
import {
  DECORATIVE_COLORS,
  STAGE_COLOR_SETS,
  stageColors,
  type StageColors,
} from './stage-color-sets';

// Stage themes (design 4.3.5, 4.3.6, Req 27.1, 27.2, 27.6, 27.7, 28.1). One MUI theme per
// Decay_Stage and surface. Text and controls sit only on `casing`, `paper` or `crtGlass`
// (plus `key` and `tag`); the `room` is the page background and carries no text. The state
// role colors (`success`, `warning`, `error` slots) are used only inside CRT readouts.

/** The surface a subtree sits on; it decides the text, control and link colors. */
export type Surface = 'casing' | 'paper' | 'crt';

export interface StageThemeInfo {
  readonly stage: DecayStage;
  readonly surface: Surface;
  readonly colors: StageColors;
}

declare module '@mui/material/styles' {
  interface Theme {
    sc: StageThemeInfo;
  }
  interface ThemeOptions {
    sc?: StageThemeInfo;
  }
}

/** Focus ring of every stage: 2 px `focus`, 2 px offset (design 4.3.5). */
function focusRing(c: StageColors) {
  return { outline: `2px solid ${c.focus}`, outlineOffset: '2px' } as const;
}

interface SurfaceColors {
  readonly bg: string;
  readonly text: string;
  readonly textMuted: string;
  /** Secondary key label and edge, links. */
  readonly control: string;
  /** Body of a secondary key. */
  readonly controlBg: string;
}

function surfaceColors(c: StageColors, surface: Surface): SurfaceColors {
  switch (surface) {
    case 'casing':
      return {
        bg: c.casing,
        text: c.casingText,
        textMuted: c.casingTextMuted,
        control: c.control,
        controlBg: c.casing,
      };
    case 'paper':
      return {
        bg: c.paper,
        text: c.ink,
        textMuted: c.inkMuted,
        control: c.control,
        controlBg: c.casing,
      };
    case 'crt':
      return {
        bg: c.crtGlass,
        text: c.crtText,
        textMuted: c.crtTextMuted,
        control: c.crtText,
        controlBg: c.crtGlass,
      };
  }
}

function buildTheme(stage: DecayStage, surface: Surface): Theme {
  const c = stageColors(stage);
  const s = surfaceColors(c, surface);
  const secondaryKey = {
    color: s.control,
    borderColor: s.control,
    backgroundColor: s.controlBg,
  } as const;
  return createTheme({
    sc: { stage, surface, colors: c },
    palette: {
      // CRT glass is dark, so MUI's disabled and hover tints follow the dark mode there.
      mode: surface === 'crt' ? 'dark' : 'light',
      background: { default: c.room, paper: s.bg },
      primary: { main: c.key, dark: c.keyEdge, contrastText: c.keyLabel },
      secondary: { main: s.control, contrastText: s.controlBg },
      // State roles: only rendered inside CRT readouts (chips, traces, CRT text).
      success: { main: c.healthy, contrastText: c.crtGlass },
      warning: { main: c.adverse, contrastText: c.crtGlass },
      error: { main: c.flatline, contrastText: c.crtGlass },
      text: { primary: s.text, secondary: s.textMuted },
      divider: s.textMuted,
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          ':root': stageCssVars(stage),
          ':focus-visible': focusRing(c),
        },
      },
      MuiButtonBase: {
        styleOverrides: {
          // ButtonBase resets the outline, so set the ring on its focus-visible class too.
          root: { '&.Mui-focusVisible': focusRing(c) },
        },
      },
      MuiPaper: {
        // `.sc-casing` and `.sc-paper` surfaces (design 4.3.8.1); decay motion targets them.
        defaultProps: surface === 'crt' ? {} : { className: `sc-${surface}` },
        styleOverrides: {
          root: {
            backgroundImage: 'none',
            backgroundColor: s.bg,
            color: s.text,
            border: `1px solid ${DECORATIVE_COLORS.grime}`,
          },
        },
      },
      MuiButton: {
        styleOverrides: {
          // Maroon primary key: a raised key cap with an off-white label.
          contained: {
            backgroundColor: c.key,
            color: c.keyLabel,
            border: `1px solid ${c.keyEdge}`,
            boxShadow: `0 2px 0 ${c.keyEdge}`,
            '&:hover': { backgroundColor: c.key, boxShadow: `0 1px 0 ${c.keyEdge}` },
          },
          // Every other control: a beige secondary key with a `control` edge.
          outlined: { ...secondaryKey, '&:hover': secondaryKey },
          text: { ...secondaryKey, border: `1px solid ${s.control}`, '&:hover': secondaryKey },
        },
      },
      MuiChip: {
        styleOverrides: {
          // Chips are small inset CRT readouts: role colors are declared on crtGlass only.
          root: {
            backgroundColor: c.crtGlass,
            '&.MuiChip-colorDefault': { color: c.crtText, borderColor: c.crtTextMuted },
            '& .MuiChip-icon': { color: 'inherit' },
          },
        },
      },
      MuiLink: {
        styleOverrides: {
          root: { color: s.control, textDecorationColor: s.control },
        },
      },
    },
  });
}

const cache = new Map<string, Theme>();

/** The memoized theme of a stage on one surface. */
export function surfaceTheme(stage: DecayStage, surface: Surface): Theme {
  const key = `${stage}:${surface}`;
  let theme = cache.get(key);
  if (theme === undefined) {
    theme = buildTheme(stage, surface);
    cache.set(key, theme);
  }
  return theme;
}

/** The casing theme of a Decay_Stage (four themes, memoized). */
export function stageTheme(stage: DecayStage): Theme {
  return surfaceTheme(stage, 'casing');
}

const kebab = (name: string) => name.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);

/**
 * `--sc-*` custom properties of a stage for SVG and decorations, e.g. `--sc-crt-glass`.
 * DIMMING also gets `--sc-room-low`, `--sc-casing-low` and `--sc-paper-low`.
 */
export function stageCssVars(stage: DecayStage): Readonly<Record<string, string>> {
  const { low, ...colors } = STAGE_COLOR_SETS[stage];
  const vars: Record<string, string> = {};
  for (const [name, value] of Object.entries({ ...colors, ...DECORATIVE_COLORS })) {
    vars[`--sc-${kebab(name)}`] = value;
  }
  if (low !== undefined) {
    for (const [name, value] of Object.entries(low)) vars[`--sc-${kebab(name)}-low`] = value;
  }
  return vars;
}

/** The root layout's theme (design 4.3.6): STERILE casing. */
export const theme = stageTheme('STERILE');
