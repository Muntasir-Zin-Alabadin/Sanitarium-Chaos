import { createTheme } from '@mui/material/styles';
import { tokens } from './tokens';

export const theme = createTheme({
  palette: {
    mode: 'dark',
    background: { default: tokens.bg, paper: tokens.panel },
    primary: { main: tokens.healthy, contrastText: tokens.onHealthy },
    success: { main: tokens.healthy, contrastText: tokens.onHealthy },
    warning: { main: tokens.adverse },
    error: { main: tokens.flatline },
    text: { primary: tokens.text, secondary: tokens.textMuted },
    divider: tokens.border,
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        // Visible keyboard focus ring (ui-ux.md): 2 px healthy green, 2 px offset.
        ':focus-visible': { outline: `2px solid ${tokens.healthy}`, outlineOffset: '2px' },
      },
    },
    MuiButtonBase: {
      styleOverrides: {
        // ButtonBase resets the outline, so set the ring on its focus-visible class too.
        root: {
          '&.Mui-focusVisible': {
            outline: `2px solid ${tokens.healthy}`,
            outlineOffset: '2px',
          },
        },
      },
    },
    MuiPaper: {
      styleOverrides: {
        // Dark-mode Paper adds a white overlay gradient by default; keep the
        // panel token exact.
        root: { backgroundImage: 'none', border: `1px solid ${tokens.border}` },
      },
    },
  },
});
