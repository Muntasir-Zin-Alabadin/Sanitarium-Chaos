import {
  renderMarkup,
  unescapeHtmlText,
} from '@/components/examination/__fixtures__/static-markup';
import { FacilityApp } from '@/components/FacilityApp';
import { AWAKENING_TITLE, initialGateState } from '@/state/awakening';
import { appStore } from '@/state/store';
import { AwakeningScreen } from './AwakeningScreen';
import { CapacityNotice } from './CapacityNotice';

const count = (html: string, needle: string) => html.split(needle).length - 1;

/** Renders the whole app with the given gate state in the store's server snapshot. */
function renderAppWithGate(gate: ReturnType<typeof initialGateState>): string {
  const initial = appStore.getInitialState();
  const saved = { ...initial };
  Object.assign(initial, { gate });
  try {
    return renderMarkup(<FacilityApp />);
  } finally {
    Object.assign(initial, saved);
  }
}

describe('Awakening screen (STERILE look)', () => {
  it('shows the title on a sign plate and the rotating message on a CRT readout', () => {
    const html = renderMarkup(
      <AwakeningScreen gate={initialGateState()} origin="https://api.example" onRetry={() => {}} />,
    );
    const text = unescapeHtmlText(html);
    expect(text).toContain(AWAKENING_TITLE);
    expect(html).toMatch(/<h1[^>]*>Awakening Facility Telemetry Systems\.\.\.<\/h1>/);
    const readout = html.slice(html.indexOf('data-testid="awakening-readout"'));
    expect(readout.slice(0, readout.indexOf('</div>'))).toContain('Establishing secure');
    expect(html.slice(0, html.indexOf('data-testid="awakening-readout"'))).toContain(
      'data-surface="crt"',
    );
    expect(html).not.toContain('data-key="primary"');
  });

  it('FAILED offers exactly one primary Retry key and the diagnostics', () => {
    const gate = { ...initialGateState(), status: 'FAILED' as const, attempts: 7 };
    const html = renderMarkup(
      <AwakeningScreen gate={gate} origin="https://api.example" onRetry={() => {}} />,
    );
    expect(count(html, 'data-key="primary"')).toBe(1);
    expect(html).toContain('data-testid="awakening-retry"');
    expect(unescapeHtmlText(html)).toContain('https://api.example');
  });

  it('the capacity screen repeats the notice on a CRT readout', () => {
    const text = unescapeHtmlText(renderMarkup(<CapacityNotice waitMs={30_000} />));
    expect(text).toContain('Admissions Temporarily Closed');
    expect(text).toContain('A new admission attempt starts in about 30 seconds.');
  });

  it('the header with the Sound_Toggle is visible on the Awakening_Screen, in STERILE', () => {
    const html = renderAppWithGate(initialGateState());
    expect(html).toContain('data-testid="awakening-screen"');
    expect(html).toContain('MONITOR SOUND');
    expect(html).toContain('data-decay-stage="STERILE"');
    expect(count(html, 'aria-live=')).toBe(1);
  });

  it('gate CAPACITY lists the capacity notice in the Status_Area', () => {
    const gate = { ...initialGateState(), status: 'CAPACITY' as const, waitMs: 30_000 };
    const html = renderAppWithGate(gate);
    const area = html.slice(html.indexOf('data-testid="status-area"'));
    expect(area).toContain('data-kind="CAPACITY"');
    expect(unescapeHtmlText(area)).toContain('ADMISSIONS TEMPORARILY CLOSED');
    expect(html).toContain('data-testid="capacity-notice"');
  });
});
