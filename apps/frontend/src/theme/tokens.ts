// Theme tokens (design 4.3.6, steering ui-ux.md). Components use the MUI
// theme built from these values; no ad-hoc hex values elsewhere.
export const tokens = {
  bg: '#07080A',
  panel: '#0D1015',
  healthy: '#00F5A0',
  adverse: '#FFB020',
  flatline: '#FF1E42',
  text: '#E6EDF3',
  textMuted: '#9BA7B4',
  border: '#1E2530',
  onHealthy: '#07080A',
  // Cold clinical teal (hue 186): headings, ward signs, chart labels and
  // decorative frames only. Never a state; state keeps icon + text + color.
  accent: '#2EC4D6',
  // EKG grid lines behind panels. Decorative only, carries no information.
  grid: '#14201C',
} as const;

export type TokenName = keyof typeof tokens;
