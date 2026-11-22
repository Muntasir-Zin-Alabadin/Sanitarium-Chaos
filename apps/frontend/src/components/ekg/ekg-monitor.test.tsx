import { ThemeProvider } from '@mui/material/styles';
import { deriveEkgState, ekgPointForStatus, type EkgReading } from '@sanitarium/contracts';
import {
  renderMarkup,
  unescapeHtmlText,
} from '@/components/examination/__fixtures__/static-markup';
import { PRIMARY, verificationView } from '@/lib/care/__fixtures__/care';
import { cardEkgReading } from '@/lib/ekg/card-reading';
import { EKG_VIEWBOX, patientShortName, waveformPath } from '@/lib/ekg/waveform';
import { completedView } from '@/lib/examination/__fixtures__/examination';
import { telemetryReading } from '@/lib/examination/view-model';
import { theme } from '@/theme/theme';
import { STAGE_COLOR_SETS } from '@/theme/stage-color-sets';
import { EkgMonitorView, TELEMETRY_NOT_LOADED, type EkgMonitorViewProps } from './EkgMonitor';

// Static-markup render tests of the EKG monitor (no DOM library), plus the pure helpers.

const untreated = { version: 0, resetEpoch: 0 };
const treated = { version: 1, resetEpoch: 0 };

const tokens = STAGE_COLOR_SETS.STERILE;

const IDLE = deriveEkgState({ treatment: untreated, examination: null });
const FLATLINE = telemetryReading(untreated, completedView());
const RECOVERED = telemetryReading(treated, completedView(), [verificationView('PASS')]);
const RESET = telemetryReading({ version: 2, resetEpoch: 1 }, completedView());

function render(props: Partial<EkgMonitorViewProps> & { reading: EkgReading | null }): string {
  return renderMarkup(
    <ThemeProvider theme={theme}>
      <EkgMonitorView
        patientLabel="Ledger / Transfer"
        variant="mini"
        reducedMotion={false}
        {...props}
      />
    </ThemeProvider>,
  );
}

const attr = (html: string, name: string): string | undefined =>
  new RegExp(`${name}="([^"]*)"`).exec(html)?.[1];

/** The waveform `<path>` stroke (the grid uses `<line>`). */
const pathStroke = (html: string): string | undefined =>
  /<path[^>]*stroke="([^"]*)"/.exec(html)?.[1];

describe('EkgMonitorView', () => {
  it('IDLE: explicit idle label, no waveform path and no motion', () => {
    const html = render({ reading: IDLE });
    expect(attr(html, 'role')).toBe('img');
    expect(unescapeHtmlText(attr(html, 'aria-label') ?? '')).toBe(
      'Ledger patient: no telemetry recorded, leads not connected',
    );
    expect(html).not.toContain('<path');
    expect(html).not.toContain('data-testid="ekg-sweep"');
    expect(attr(html, 'data-motion')).toBe('static');
    expect(html).toContain('data-testid="ekg-idle-label"');
    expect(html).toContain('Telemetry: NO TELEMETRY RECORDED');
  });

  it('FLATLINE: draws the recorded waveform in the flatline color and sweeps', () => {
    const html = render({ reading: FLATLINE });
    expect(unescapeHtmlText(attr(html, 'aria-label') ?? '')).toBe(
      'Ledger patient: flatline recorded, no pulse',
    );
    expect(pathStroke(html)).toBe(tokens.flatline);
    expect(attr(html, 'data-ekg-state')).toBe('FLATLINE');
    expect(attr(html, 'data-motion')).toBe('sweep');
    expect(html).toContain('data-testid="ekg-sweep"');
    expect(html).not.toContain('data-testid="ekg-idle-label"');
  });

  it('RECOVERED and ADVERSE use the healthy and adverse colors', () => {
    const recovered = render({ reading: RECOVERED, variant: 'large' });
    expect(pathStroke(recovered)).toBe(tokens.healthy);
    expect(attr(recovered, 'data-variant')).toBe('large');
    expect(unescapeHtmlText(attr(recovered, 'aria-label') ?? '')).toBe(
      'Ledger patient: cure verified for the tested payload',
    );
    const adverse = render({
      reading: telemetryReading(untreated, completedView({ results: [] })),
    });
    expect(attr(adverse, 'data-ekg-state')).toBe('ADVERSE');
    expect(pathStroke(adverse)).toBe(tokens.adverse);
  });

  it('reset variant: idle drawing with the reset text', () => {
    const html = render({ reading: RESET });
    expect(attr(html, 'data-ekg-state')).toBe('RESET');
    expect(html).not.toContain('<path');
    expect(unescapeHtmlText(attr(html, 'aria-label') ?? '')).toBe(
      'Ledger patient: reset, no new telemetry, leads not connected',
    );
  });

  it('reduced motion: the same drawing, fully static', () => {
    const moving = render({ reading: FLATLINE });
    const still = render({ reading: FLATLINE, reducedMotion: true });
    expect(attr(still, 'data-motion')).toBe('static');
    expect(still).not.toContain('data-testid="ekg-sweep"');
    expect(attr(still, ' d')).toBe(attr(moving, ' d'));
  });

  it('not loaded: says so, draws nothing', () => {
    const html = render({ reading: null });
    expect(unescapeHtmlText(attr(html, 'aria-label') ?? '')).toBe(
      'Ledger patient: telemetry not loaded',
    );
    expect(html).not.toContain('<path');
    expect(html).toContain(`Telemetry: ${TELEMETRY_NOT_LOADED}`);
  });

  it('scales to the container: viewBox and 100% width; text can be hidden', () => {
    const html = render({ reading: FLATLINE, variant: 'large', showText: false });
    expect(attr(html, 'viewBox')).toBe('0 0 600 140');
    expect(attr(html, 'width')).toBe('100%');
    expect(html).not.toContain('data-testid="ekg-text"');
  });
});

describe('waveformPath', () => {
  const { width, height } = EKG_VIEWBOX.mini;

  it('is empty without points', () => {
    expect(waveformPath([], width, height)).toBe('');
  });

  it('draws a spike for 2xx, a dip for 4xx and a level line for 5xx', () => {
    const ys = (status: number) =>
      waveformPath([ekgPointForStatus(status)], width, height)
        .split(/[ML]/)
        .filter((s) => s.trim() !== '')
        .map((s) => Number(s.trim().split(' ')[1]));
    const mid = height / 2;
    expect(Math.min(...ys(200))).toBeLessThan(mid - 10);
    expect(Math.max(...ys(404))).toBeGreaterThan(mid);
    expect(Math.max(...ys(404))).toBeLessThan(mid + 10);
    expect(new Set(ys(500))).toEqual(new Set([mid]));
  });

  it('gives each recorded result one segment and ends at the right edge', () => {
    const path = waveformPath(FLATLINE.waveform, width, height);
    expect(path.startsWith('M0 ')).toBe(true);
    expect(path.endsWith(`L${width} ${height / 2}`)).toBe(true);
  });
});

describe('patientShortName and cardEkgReading', () => {
  it('uses the first part of the label', () => {
    expect(patientShortName('Ledger / Transfer')).toBe('Ledger');
    expect(patientShortName('Single')).toBe('Single');
  });

  it('is not loaded while a recorded Examination or its Verify Cure history is missing', () => {
    const patient = {
      treatment: { ...treated, state: 'TREATED' as const, treatmentTitle: 't', resolves: 'r' },
    };
    expect(cardEkgReading({ ...patient, latestExaminationId: 'x' }, null, {})).toBeNull();
    expect(cardEkgReading(patient, completedView(), {})).toBeNull();
    expect(cardEkgReading(patient, null, {})?.state).toBe('IDLE');
    const care = { [PRIMARY.id]: { loaded: true, verifications: [verificationView('PASS')] } };
    expect(cardEkgReading(patient, completedView(), care)?.state).toBe('RECOVERED');
  });
});
