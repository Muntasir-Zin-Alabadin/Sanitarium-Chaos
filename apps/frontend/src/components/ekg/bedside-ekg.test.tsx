import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ThemeProvider } from '@mui/material/styles';
import {
  EKG_TEXT,
  deriveEkgState,
  ekgPointForStatus,
  type EkgReading,
} from '@sanitarium/contracts';
import {
  renderMarkup,
  unescapeHtmlText,
} from '@/components/examination/__fixtures__/static-markup';
import { verificationView } from '@/lib/care/__fixtures__/care';
import { completedView } from '@/lib/examination/__fixtures__/examination';
import { telemetryReading } from '@/lib/examination/view-model';
import { tracePoints } from '@/lib/ekg/trace-path';
import { buildBeatStrip } from '@/lib/ekg/beat-strip';
import { theme } from '@/theme/theme';
import { STAGE_COLOR_SETS } from '@/theme/stage-color-sets';
import { BedsideEkgView, HISTORY_LABEL, type BedsideEkgViewProps } from './BedsideEkg';
import { ERASE_GAP, penFrame } from './use-pen-loop';

// Static-markup render tests of the bedside EKG (task 5.31, design 4.3.5.1). Effects do not
// run in a static render, so the markup is the first frame of the pen loop.

const untreated = { version: 0, resetEpoch: 0 };
const treated = { version: 1, resetEpoch: 0 };
const tokens = STAGE_COLOR_SETS.STERILE;

const IDLE = deriveEkgState({ treatment: untreated, examination: null });
const RESET = telemetryReading({ version: 2, resetEpoch: 1 }, completedView());
const FLATLINE = telemetryReading(untreated, completedView());
const RECOVERED = telemetryReading(treated, completedView(), [verificationView('PASS')]);
const ADVERSE = telemetryReading(untreated, completedView({ results: [] }));
const STABLE: EkgReading = {
  state: 'STABLE',
  note: null,
  text: EKG_TEXT.STABLE,
  waveform: [ekgPointForStatus(200), ekgPointForStatus(400)],
};

function render(props: Partial<BedsideEkgViewProps> & { reading: EkgReading | null }): string {
  return renderMarkup(
    <ThemeProvider theme={theme}>
      <BedsideEkgView
        patientLabel="Ledger / Transfer"
        variant="large"
        reducedMotion={false}
        {...props}
      />
    </ThemeProvider>,
  );
}

const attr = (html: string, name: string): string | undefined =>
  new RegExp(`${name}="([^"]*)"`).exec(html)?.[1];
const count = (html: string, needle: string): number => html.split(needle).length - 1;

/** The `role="img"` element's inner markup, to check the visible texts sit outside it. */
function imgInner(html: string): string {
  const startTag = /<div[^>]*role="img"[^>]*>/.exec(html);
  if (startTag === null) return '';
  const from = startTag.index + startTag[0].length;
  return html.slice(from, html.indexOf('</svg>', from));
}

describe('BedsideEkgView texts and text alternative', () => {
  it('IDLE: no trace, no pen, "LEADS NOT CONNECTED" and the IDLE text', () => {
    const html = render({ reading: IDLE });
    expect(unescapeHtmlText(attr(html, 'aria-label') ?? '')).toBe(
      'Ledger patient: no telemetry recorded, leads not connected',
    );
    expect(html).not.toContain('data-testid="ekg-trace"');
    expect(html).not.toContain('data-testid="ekg-pen"');
    expect(html).not.toContain('<path');
    expect(html).toContain('LEADS NOT CONNECTED');
    expect(html).toContain(EKG_TEXT.IDLE);
    expect(attr(html, 'data-rhythm')).toBe('NONE');
    expect(attr(html, 'data-motion')).toBe('static');
  });

  it('reset variant: IDLE drawing with the reset text and leads not connected', () => {
    const html = render({ reading: RESET });
    expect(attr(html, 'data-ekg-state')).toBe('RESET');
    expect(html).not.toContain('<path');
    expect(html).toContain('RESET, NO NEW TELEMETRY');
    expect(html).toContain('LEADS NOT CONNECTED');
  });

  it('the "NO PULSE" halo is a box-shadow, never a text-shadow under the glyphs', () => {
    // A text-shadow blends `flatline` into the background of the text (axe found #ff5a66
    // on #502627 at some glow phases); design 4.3.8.2 keeps decoration from under text.
    const css = readFileSync(join(__dirname, 'bedside-ekg.css'), 'utf8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    );
    expect(css).not.toContain('text-shadow');
    expect(css).toContain('box-shadow');
  });

  it('FLATLINE: flat trace in the flatline color, "NO PULSE" with the glow class', () => {
    const html = render({ reading: FLATLINE });
    expect(unescapeHtmlText(attr(html, 'aria-label') ?? '')).toBe(
      'Ledger patient: flatline recorded, no pulse',
    );
    expect(attr(html, 'data-rhythm')).toBe('FLAT');
    expect(html).toContain('NO PULSE');
    expect(html).toContain('sc-no-pulse-glow');
    expect(html).toContain(`stroke="${tokens.flatline}"`);
    // Flat slots only: every vertex is on the baseline.
    const d = attr(html, ' d') ?? '';
    const ys = new Set(
      d
        .split(/[ML]/)
        .filter(Boolean)
        .map((p) => p.trim().split(' ')[1]),
    );
    expect(ys).toEqual(new Set(['70']));
    expect(html).not.toContain(HISTORY_LABEL);
  });

  it('RECOVERED: healthy trace, 60/min rate tagged atmosphere, and the history strip', () => {
    const html = render({ reading: RECOVERED });
    expect(attr(html, 'data-rhythm')).toBe('REGULAR_60');
    expect(html).toContain(`stroke="${tokens.healthy}"`);
    expect(html).toContain('RHYTHM 60/MIN');
    expect(html).toContain('(atmosphere)');
    expect(html).toContain(HISTORY_LABEL);
    expect(html).toContain(EKG_TEXT.RECOVERED);
  });

  it('ADVERSE and STABLE: adverse and healthy traces with their rate labels', () => {
    const adverse = render({ reading: ADVERSE });
    expect(attr(adverse, 'data-rhythm')).toBe('IRREGULAR_110');
    expect(adverse).toContain('RHYTHM 110/MIN IRREGULAR');
    expect(adverse).toContain(`stroke="${tokens.adverse}"`);
    const stable = render({ reading: STABLE });
    expect(stable).toContain(EKG_TEXT.STABLE);
    expect(stable).toContain('RHYTHM 60/MIN');
  });

  it('keeps the visible texts outside the role="img" element and adds no live region', () => {
    for (const reading of [IDLE, FLATLINE, RECOVERED]) {
      const html = render({ reading });
      expect(count(html, 'role="img"')).toBe(1);
      const inner = imgInner(html);
      expect(inner).not.toContain(reading.text);
      expect(inner).not.toContain('NO PULSE');
      expect(inner).not.toContain('LEADS NOT CONNECTED');
      expect(html).not.toContain('aria-live');
      expect(html).not.toMatch(/role="(status|alert)"/);
    }
  });

  it('mini variant: no history strip and no rate label', () => {
    const html = render({ reading: RECOVERED, variant: 'mini' });
    expect(html).not.toContain(HISTORY_LABEL);
    expect(html).not.toContain('RHYTHM 60/MIN');
  });

  it('not loaded: says so, draws nothing', () => {
    const html = render({ reading: null });
    expect(unescapeHtmlText(attr(html, 'aria-label') ?? '')).toBe(
      'Ledger patient: telemetry not loaded',
    );
    expect(html).not.toContain('<path');
  });
});

describe('BedsideEkgView pen trace and reduced motion', () => {
  it('draws the loop path twice with two clips and a pen dot', () => {
    const html = render({ reading: RECOVERED });
    expect(attr(html, 'data-motion')).toBe('pen');
    expect(count(html, 'data-testid="ekg-trace"')).toBe(2);
    expect(count(html, '<clipPath')).toBe(2);
    expect(count(html, 'clip-path="url(#')).toBe(2);
    expect(html).toContain('data-testid="ekg-pen"');
  });

  it('reduced motion: the same path once, without clips or pen, and the same texts', () => {
    const moving = render({ reading: RECOVERED });
    const still = render({ reading: RECOVERED, reducedMotion: true });
    expect(attr(still, 'data-motion')).toBe('static');
    expect(count(still, 'data-testid="ekg-trace"')).toBe(1);
    expect(still).not.toContain('<clipPath');
    expect(still).not.toContain('data-testid="ekg-pen"');
    expect(attr(still, ' d')).toBe(attr(moving, ' d'));
    expect(still).toContain(HISTORY_LABEL);
    const flat = render({ reading: FLATLINE, reducedMotion: true });
    expect(flat).toContain('NO PULSE');
    expect(flat).not.toContain('sc-no-pulse-glow');
  });
});

describe('penFrame and tracePoints', () => {
  it('erases a 6% gap ahead of the pen and wraps at the loop end', () => {
    expect(penFrame(500, 1000, 600)).toEqual({
      penX: 300,
      currentWidth: 300,
      previousX: 300 + ERASE_GAP * 600,
      previousWidth: 600 - 300 - ERASE_GAP * 600,
    });
    expect(penFrame(1250, 1000, 600).penX).toBe(150);
    expect(penFrame(990, 1000, 600).previousWidth).toBe(0);
  });

  it('spans the full width and peaks only in NORMAL and WEAK slots', () => {
    const strip = buildBeatStrip(STABLE);
    const pts = tracePoints(strip.slots, 600, 140);
    expect(pts[0]).toEqual({ x: 0, y: 70 });
    expect(pts.at(-1)).toEqual({ x: 600, y: 70 });
    expect(Math.min(...pts.map((p) => p.y))).toBeLessThan(20);
    expect(tracePoints([], 600, 140)).toEqual([]);
  });
});
