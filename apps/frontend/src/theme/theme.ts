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
    MuiPaper: {
      styleOverrides: {
        // Dark-mode Paper adds a white overlay gradient by default; keep the
        // panel token exact.
        root: { backgroundImage: 'none', border: `1px solid ${tokens.border}` },
      },
    },
  },
});
