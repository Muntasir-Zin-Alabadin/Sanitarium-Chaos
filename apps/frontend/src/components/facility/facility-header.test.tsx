import { FACILITY_NAME } from '@sanitarium/contracts';
import { renderMarkup } from '@/components/examination/__fixtures__/static-markup';
import { FacilityHeaderView, SOUND_TOGGLE_LABEL } from './FacilityHeader';

// FacilityHeader with the Sound_Toggle (task 5.36, design 4.3.3, 4.3.7, Req 27.30, 28.12).

function toggleMarkup(html: string): string {
  const start = html.lastIndexOf('<button', html.indexOf('data-testid="sound-toggle"'));
  return html.slice(start, html.indexOf('</button>', start) + '</button>'.length);
}

const header = (enabled: boolean) =>
  renderMarkup(<FacilityHeaderView sound={{ enabled, onToggle: () => undefined }} />);

describe('FacilityHeader', () => {
  it('shows the facility name, the help link and the Sound_Toggle', () => {
    const html = header(true);
    expect(html).toMatch(/<header [^>]*data-testid="facility-header"/);
    expect(html).toContain(FACILITY_NAME);
    expect(html).toMatch(/<a [^>]*href="\/help\/"/);
    expect(html).toContain(SOUND_TOGGLE_LABEL);
  });

  it.each([
    [true, 'ON'],
    [false, 'OFF'],
  ])('toggle with enabled=%s is a pressed-state button with an aria-hidden %s lamp', (on, lamp) => {
    const button = toggleMarkup(header(on));
    expect(button).toMatch(/^<button [^>]*type="button"/);
    expect(button).toContain(`aria-pressed="${String(on)}"`);
    expect(button).toContain('data-key="secondary"');
    expect(button).toContain('MONITOR SOUND');
    expect(button).toMatch(
      new RegExp(`<span [^>]*aria-hidden="true"[^>]*data-testid="sound-lamp"[^>]*>${lamp}</span>`),
    );
    // The speaker icon is decorative.
    expect(button).toMatch(/<svg [^>]*aria-hidden="true"/);
  });
});
