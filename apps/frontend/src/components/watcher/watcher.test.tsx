import { ThemeProvider } from '@mui/material/styles';
import { deriveEkgState, type EkgReading } from '@sanitarium/contracts';
import {
  renderMarkup,
  unescapeHtmlText,
} from '@/components/examination/__fixtures__/static-markup';
import { verificationView } from '@/lib/care/__fixtures__/care';
import { completedView } from '@/lib/examination/__fixtures__/examination';
import { telemetryReading } from '@/lib/examination/view-model';
import { STAGE_COLOR_SETS } from '@/theme/stage-color-sets';
import { theme } from '@/theme/theme';
import {
  LIGHTS_OUT_COOLDOWN_MS,
  LIGHTS_OUT_FADE_MS,
  LIGHTS_OUT_HOLD_MS,
  LIGHTS_OUT_RETURN_MS,
  LIGHTS_OUT_TEXT,
  createLightsOut,
  type LightsOutPhase,
} from '@/lib/watcher/lights-out';
import {
  LightsOutOverlay,
  WATCHER_HEADER_SIZE_PX,
  WatcherView,
  type WatcherViewProps,
} from './Watcher';

// Static-markup render tests of the Watcher (task 5.8). Effects do not run in a static
// render, so the markup shows the eye before any pointer tracking.

const untreated = { version: 0, resetEpoch: 0 };
const IDLE = deriveEkgState({ treatment: untreated, examination: null });
const FLATLINE = telemetryReading(untreated, completedView());
const RECOVERED = telemetryReading({ version: 1, resetEpoch: 0 }, completedView(), [
  verificationView('PASS'),
]);
const ADVERSE = telemetryReading(untreated, completedView({ results: [] }));

function render(props: Partial<WatcherViewProps> & { reading: EkgReading | null }): string {
  return renderMarkup(
    <ThemeProvider theme={theme}>
      <WatcherView
        patientLabel="Ledger / Transfer"
        autopsyOpen={false}
        reducedMotion={false}
        {...props}
      />
    </ThemeProvider>,
  );
}

const attr = (html: string, name: string): string | undefined =>
  new RegExp(`${name}="([^"]*)"`).exec(html)?.[1];

describe('WatcherView', () => {
  it('is one role="img" whose label states the Patient state', () => {
    const html = render({ reading: FLATLINE });
    expect(html.split('role="img"').length - 1).toBe(1);
    expect(unescapeHtmlText(attr(html, 'aria-label') ?? '')).toBe(
      'Watcher: Ledger patient: flatline recorded, no pulse',
    );
    expect(unescapeHtmlText(attr(render({ reading: IDLE }), 'aria-label') ?? '')).toBe(
      'Watcher: Ledger patient: no telemetry recorded, leads not connected',
    );
    expect(unescapeHtmlText(attr(render({ reading: null }), 'aria-label') ?? '')).toBe(
      'Watcher: Ledger patient: telemetry not loaded',
    );
    expect(html).not.toContain('aria-live');
    expect(html).not.toMatch(/role="(status|alert)"/);
  });

  it('narrows on FLATLINE, relaxes on RECOVERED and is open otherwise', () => {
    expect(attr(render({ reading: FLATLINE }), 'data-watcher-mood')).toBe('NARROW');
    expect(attr(render({ reading: RECOVERED }), 'data-watcher-mood')).toBe('RELAXED');
    expect(attr(render({ reading: ADVERSE }), 'data-watcher-mood')).toBe('OPEN');
    expect(attr(render({ reading: IDLE }), 'data-watcher-mood')).toBe('OPEN');
  });

  it('closes while the Autopsy panel is open: lid line drawn, no tracking', () => {
    const html = render({ reading: FLATLINE, autopsyOpen: true });
    expect(attr(html, 'data-watcher-mood')).toBe('CLOSED');
    expect(attr(html, 'data-aperture')).toBe('0');
    expect(html).toContain('data-testid="watcher-lid"');
    expect(attr(html, 'data-motion')).toBe('static');
    expect(render({ reading: FLATLINE })).not.toContain('data-testid="watcher-lid"');
  });

  it('tracks only without reduced motion; the eye is static under reduced motion', () => {
    expect(attr(render({ reading: ADVERSE }), 'data-motion')).toBe('tracking');
    const still = render({ reading: ADVERSE, reducedMotion: true });
    expect(attr(still, 'data-motion')).toBe('static');
    expect(still).toContain('transition:none');
  });

  it('renders at 72 px by default and small in the header size', () => {
    expect(render({ reading: IDLE })).toMatch(/<svg[^>]*width="72" height="72"/);
    const small = render({ reading: IDLE, size: WATCHER_HEADER_SIZE_PX });
    expect(small).toMatch(/<svg[^>]*width="32" height="32"/);
    expect(small.split('role="img"').length - 1).toBe(1);
  });

  it('uses only stage variables, never a state role color', () => {
    for (const reading of [IDLE, FLATLINE, RECOVERED, ADVERSE]) {
      const html = render({ reading }).toLowerCase();
      expect(html).toContain('var(--sc-casing)');
      expect(html).toContain('var(--sc-crt-glass)');
      for (const set of Object.values(STAGE_COLOR_SETS)) {
        for (const role of [set.healthy, set.adverse, set.flatline]) {
          expect(html).not.toContain(role.toLowerCase());
        }
      }
    }
  });
});

describe('Watcher lights-out: eye button and overlay markup', () => {
  it('adds a button named "Cover the Watcher\'s eye" and keeps one role="img"', () => {
    const html = render({ reading: FLATLINE, onCover: () => undefined });
    expect(html).toMatch(/<button[^>]*type="button"[^>]*aria-label="Cover the Watcher&#x27;s eye"/);
    expect(html.split('role="img"').length - 1).toBe(1);
    expect(render({ reading: FLATLINE })).not.toContain('<button');
  });

  it('marks the iris that hover dilates (CSS only, never a blackout trigger)', () => {
    const html = render({ reading: IDLE, onCover: () => undefined });
    expect(html).toContain('class="sc-watcher-iris"');
    expect(html).not.toMatch(/onmouseenter|onpointerenter/i);
  });

  it('overlay shows the text on CRT glass, hidden from AT, and nothing while OFF', () => {
    const dark = renderMarkup(
      <ThemeProvider theme={theme}>
        <LightsOutOverlay phase="DARK" onRestore={() => undefined} />
      </ThemeProvider>,
    );
    expect(dark).toContain(LIGHTS_OUT_TEXT);
    expect(dark).toContain('aria-hidden="true"');
    expect(dark).not.toContain('aria-live');
    expect(dark).not.toMatch(/role="(status|alert)"/);
    const off = renderMarkup(
      <ThemeProvider theme={theme}>
        <LightsOutOverlay phase="OFF" onRestore={() => undefined} />
      </ThemeProvider>,
    );
    expect(off).toBe('');
  });
});

describe('Watcher lights-out controller (fake timers)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  function setup(reducedMotion = false) {
    const phases: LightsOutPhase[] = [];
    const calls = { start: 0, restore: 0 };
    const ctl = createLightsOut({
      now: () => Date.now(),
      setTimeout: (cb, ms) => setTimeout(cb, ms),
      clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
      reducedMotion: () => reducedMotion,
      onPhase: (p) => phases.push(p),
      onStart: () => {
        calls.start += 1;
      },
      onRestore: () => {
        calls.restore += 1;
      },
    });
    return { ctl, phases, calls };
  }

  it('fades in once, holds, dims up once, then restores focus', () => {
    const { ctl, phases, calls } = setup();
    expect(ctl.trigger()).toBe(true);
    expect(calls.start).toBe(1);
    expect(ctl.phase).toBe('FADING');
    jest.advanceTimersByTime(LIGHTS_OUT_FADE_MS);
    expect(ctl.phase).toBe('DARK');
    jest.advanceTimersByTime(LIGHTS_OUT_HOLD_MS);
    expect(ctl.phase).toBe('RETURNING');
    jest.advanceTimersByTime(LIGHTS_OUT_RETURN_MS);
    expect(ctl.phase).toBe('OFF');
    // One pass through each phase: no flicker back and forth.
    expect(phases).toEqual(['FADING', 'DARK', 'RETURNING', 'OFF']);
    expect(calls.restore).toBe(1);
  });

  it('under reduced motion dims instantly with the same dark time and no fade', () => {
    const { ctl, phases } = setup(true);
    ctl.trigger();
    expect(ctl.phase).toBe('DARK');
    jest.advanceTimersByTime(LIGHTS_OUT_FADE_MS + LIGHTS_OUT_HOLD_MS - 1);
    expect(ctl.phase).toBe('DARK');
    jest.advanceTimersByTime(1);
    expect(phases).toEqual(['DARK', 'OFF']);
  });

  it('restores at once on request and ignores further timers', () => {
    const { ctl, phases, calls } = setup();
    ctl.trigger();
    jest.advanceTimersByTime(LIGHTS_OUT_FADE_MS + 100);
    ctl.restore();
    expect(ctl.phase).toBe('OFF');
    expect(calls.restore).toBe(1);
    jest.advanceTimersByTime(10_000);
    expect(phases).toEqual(['FADING', 'DARK', 'OFF']);
    ctl.restore();
    expect(calls.restore).toBe(1);
  });

  it('starts at most once per 10 s and never while running', () => {
    const { ctl, calls } = setup();
    expect(ctl.trigger()).toBe(true);
    expect(ctl.trigger()).toBe(false);
    ctl.restore();
    jest.advanceTimersByTime(LIGHTS_OUT_COOLDOWN_MS - 1);
    expect(ctl.trigger()).toBe(false);
    jest.advanceTimersByTime(1);
    expect(ctl.trigger()).toBe(true);
    expect(calls.start).toBe(2);
  });
});
