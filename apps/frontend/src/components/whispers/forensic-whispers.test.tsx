import { ThemeProvider } from '@mui/material/styles';
import { WHISPER_ATMOSPHERE, type WhisperInput } from '@sanitarium/contracts';
import { renderMarkup } from '@/components/examination/__fixtures__/static-markup';
import { completedView } from '@/lib/examination/__fixtures__/examination';
import { STAGE_COLOR_SETS } from '@/theme/stage-color-sets';
import { theme } from '@/theme/theme';
import { ForensicWhispers } from './ForensicWhispers';

function render(input: WhisperInput): string {
  return renderMarkup(
    <ThemeProvider theme={theme}>
      <ForensicWhispers {...input} />
    </ThemeProvider>,
  );
}

const count = (html: string, needle: string): number => html.split(needle).length - 1;

describe('ForensicWhispers', () => {
  const view = completedView();

  it('shows one tagged line per anomalous finding plus the atmosphere line', () => {
    const html = render({
      findings: view.findings,
      testCases: view.testCases,
      currentResetEpoch: 0,
    });
    const anomalous = view.findings.filter((f) => f.failureClass !== 'VALID_REJECTION');
    expect(anomalous.length).toBeGreaterThan(0);
    expect(count(html, 'data-whisper-tag="FROM_FINDINGS"')).toBe(anomalous.length);
    expect(count(html, 'data-whisper-tag="ATMOSPHERE"')).toBe(1);
    expect(count(html, '>FROM FINDINGS<')).toBe(anomalous.length);
    expect(count(html, '>ATMOSPHERE<')).toBe(1);
    expect(html).not.toContain('(from findings)');
    expect(html).toContain('NIGHT NURSE&#x27;S LOG');
    expect(html).toContain('sc-paper');
    expect(html).not.toContain('data-surface="crt"');
    expect(html).toContain(WHISPER_ATMOSPHERE);
    for (const f of anomalous) expect(html).toContain(`data-finding-id="${f.id}"`);
    expect(html).toContain('Telemetry lost:');
    expect(html).not.toContain('aria-live');
  });

  it('renders test names as text and uses no state role color', () => {
    const [first] = view.findings;
    if (first === undefined) throw new Error('fixture has findings');
    const html = render({
      findings: [{ ...first, failureClass: 'UNEXPECTED_CRASH' }],
      testCases: [{ id: first.testCaseId, name: '<b>bold</b>' }],
      currentResetEpoch: 0,
    });
    expect(html).not.toContain('<b>');
    expect(html).toContain(`&quot;&lt;b&gt;bold&lt;/b&gt;&quot; returned ${first.actual.status}.`);
    const lower = html.toLowerCase();
    const set = STAGE_COLOR_SETS.STERILE;
    for (const role of [set.healthy, set.adverse, set.flatline]) {
      expect(lower).not.toContain(role.toLowerCase());
    }
  });

  it('after a reset only the atmosphere line remains', () => {
    const html = render({
      findings: view.findings,
      testCases: view.testCases,
      currentResetEpoch: 1,
    });
    expect(count(html, 'data-testid="whisper"')).toBe(1);
    expect(html).toContain(WHISPER_ATMOSPHERE);
  });
});
