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
import { WATCHER_HEADER_SIZE_PX, WatcherView, type WatcherViewProps } from './Watcher';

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
