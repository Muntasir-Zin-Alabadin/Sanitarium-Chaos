'use client';

import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Link from '@mui/material/Link';
import Typography from '@mui/material/Typography';
import { FACILITY_NAME } from '@sanitarium/contracts';
import { FieldKit } from '@/components/fieldkit/FieldKit';
import { useSound } from '@/components/sound/SoundProvider';
import { useStageInfo } from '@/components/surfaces/Surfaces';
import { WATCHER_HEADER_SLOT_ID } from '@/components/watcher/Watcher';

// Sticky facility header (design 4.3.3, 4.3.7, Req 27.30, 28.12). Rendered outside the
// Awakening gate, so the Sound_Toggle is visible from the first screen and stops the
// flatline tone at any time. The toggle's accessible name is the constant "MONITOR SOUND";
// `aria-pressed` exposes the state, so the visible ON or OFF lamp is aria-hidden.

export const SOUND_TOGGLE_LABEL = 'MONITOR SOUND';

function SpeakerIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 16 16"
      width={16}
      height={16}
      style={{ display: 'block', flex: 'none' }}
    >
      <path d="M2 6h3l4-3v10l-4-3H2z" fill="currentColor" />
      <path
        d="M11 5.5a3.5 3.5 0 0 1 0 5M12.5 3.5a6 6 0 0 1 0 9"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.4}
        strokeLinecap="round"
      />
    </svg>
  );
}

export interface SoundToggleProps {
  enabled: boolean;
  onToggle(): void;
}

/** Sound_Toggle: a secondary key with a speaker icon and an ON or OFF lamp. */
export function SoundToggle({ enabled, onToggle }: SoundToggleProps) {
  const c = useStageInfo().colors;
  return (
    <Button
      type="button"
      variant="outlined"
      size="small"
      data-key="secondary"
      data-testid="sound-toggle"
      aria-pressed={enabled}
      onClick={onToggle}
      startIcon={<SpeakerIcon />}
      sx={{ fontVariantNumeric: 'tabular-nums', letterSpacing: '0.06em' }}
    >
      {SOUND_TOGGLE_LABEL}
      {/* Lamp: an inset CRT readout, so its text sits on crtGlass. */}
      <Box
        component="span"
        aria-hidden="true"
        data-testid="sound-lamp"
        sx={{
          ml: 1,
          px: 0.75,
          minWidth: '3.5ch',
          textAlign: 'center',
          borderRadius: 0.5,
          bgcolor: c.crtGlass,
          color: enabled ? c.crtText : c.crtTextMuted,
          fontWeight: 700,
        }}
      >
        {enabled ? 'ON' : 'OFF'}
      </Box>
    </Button>
  );
}

export interface FacilityHeaderViewProps {
  sound: SoundToggleProps;
}

/** Presentational header; `FacilityHeader` connects the toggle to the SoundProvider. */
export function FacilityHeaderView({ sound }: FacilityHeaderViewProps) {
  return (
    <Box
      component="header"
      data-testid="facility-header"
      sx={{
        bgcolor: 'background.paper',
        px: { xs: 2, sm: 3 },
        py: 1,
        display: 'flex',
        flexWrap: 'wrap',
        gap: 2,
        alignItems: 'center',
        borderBottom: 1,
        borderColor: 'divider',
      }}
    >
      <Typography component="p" variant="subtitle1" sx={{ fontWeight: 700, m: 0, mr: 'auto' }}>
        {FACILITY_NAME}
      </Typography>
      <Link href="/help/" variant="body2">
        Help
      </Link>
      <FieldKit />
      <SoundToggle {...sound} />
      {/* The open Room's Watcher on narrower screens (portal); `display: contents` so the
          empty slot adds no flex gap. */}
      <Box
        id={WATCHER_HEADER_SLOT_ID}
        data-testid="header-watcher-slot"
        sx={{ display: 'contents' }}
      />
    </Box>
  );
}

export function FacilityHeader() {
  const sound = useSound();
  const enabled = sound?.enabled ?? true;
  return <FacilityHeaderView sound={{ enabled, onToggle: () => sound?.setEnabled(!enabled) }} />;
}
