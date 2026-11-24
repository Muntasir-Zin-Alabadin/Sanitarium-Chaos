import { OTHER, PRIMARY, autopsyView, verificationView } from '@/lib/care/__fixtures__/care';
import { completedView } from '@/lib/examination/__fixtures__/examination';
import { EMPTY_FINDING_CARE, EMPTY_TREATMENT_OP } from '@/state/store';
import { FindingsList } from '@/components/examination/FindingsList';
import {
  renderMarkup,
  unescapeHtmlText,
} from '@/components/examination/__fixtures__/static-markup';
import { AutopsyPanel } from './AutopsyPanel';
import { ResetControl } from './ResetControl';
import { TreatmentControls } from './TreatmentControls';
import { VerifyCurePanel } from './VerifyCurePanel';

// Static-markup render tests of the care panels (no DOM library): the visible text and the
// data-testid hooks the export gate also uses.

/** Visible text of static markup: style blocks and tags removed, entities decoded. */
function textOf(markup: string): string {
  const noStyle = markup.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '');
  return unescapeHtmlText(noStyle.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
}

function count(markup: string, testId: string): number {
  return markup.split(`data-testid="${testId}"`).length - 1;
}

const treatment = {
  state: 'VULNERABLE' as const,
  version: 0,
  resetEpoch: 0,
  treatmentTitle: 'Guard the ledger transfer',
  resolves: 'Unhandled negative amount',
};
const names = new Map([[OTHER.testCaseId, 'Missing amount']]);

describe('AutopsyPanel', () => {
  it('shows progress with aria-busy and a focusable per-finding heading while the report loads', () => {
    const html = renderMarkup(
      <AutopsyPanel
        finding={PRIMARY}
        testName="Negative amount"
        entry={{ ...EMPTY_FINDING_CARE, pending: 'autopsy' }}
        autopsy={null}
      />,
    );
    expect(textOf(html)).toContain('Autopsy in progress');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain(`id="autopsy-heading-${PRIMARY.id}"`);
    expect(html).toContain('tabindex="-1"');
    expect(count(html, 'autopsy-report')).toBe(0);
  });

  it('renders observation and interpretation as separate blocks, text only, with copy buttons', () => {
    const html = renderMarkup(
      <AutopsyPanel
        finding={PRIMARY}
        testName="Negative amount"
        entry={EMPTY_FINDING_CARE}
        autopsy={autopsyView()}
      />,
    );
    const text = textOf(html);
    expect(count(html, 'autopsy-observation')).toBe(1);
    expect(count(html, 'autopsy-interpretation')).toBe(1);
    expect(text).toContain('DETERMINISTIC OBSERVATION Synthetic observation');
    expect(text).toContain('Autopsy source: DETERMINISTIC FALLBACK');
    expect(text).toContain('Fallback reason: not configured');
    expect(text).toContain('Probable root cause');
    expect(text).toContain('Recommended remediation');
    expect(text).toContain('Copy before code');
    expect(text).toContain('Copy after code');
    // Untrusted report text is escaped, never markup.
    expect(html).not.toContain('<script>x</script>');
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;');
    expect(html).not.toContain('<b>before</b>');
    expect(count(html, 'autopsy-ai-notice')).toBe(0);
  });

  it('labels an AI report AI GENERATED with no fallback reason and the untrusted notice', () => {
    const html = renderMarkup(
      <AutopsyPanel
        finding={PRIMARY}
        testName="Negative amount"
        entry={EMPTY_FINDING_CARE}
        autopsy={autopsyView({ source: 'AI_GENERATED', fallbackReason: null })}
      />,
    );
    const text = textOf(html);
    expect(text).toContain('Autopsy source: AI GENERATED');
    expect(text).toContain('AI INTERPRETATION');
    expect(text).not.toContain('Fallback reason');
    expect(count(html, 'autopsy-ai-notice')).toBe(1);
    expect(text).toContain('Treat it as untrusted text');
    expect(text).not.toMatch(/\breal\b/i);
  });
});

describe('TreatmentControls and ResetControl', () => {
  it('names the weakness, says simulated patch and shows the exact label', () => {
    const html = renderMarkup(
      <TreatmentControls treatment={treatment} op={EMPTY_TREATMENT_OP} onApply={() => undefined} />,
    );
    const text = textOf(html);
    expect(text).toContain('APPLY RECOMMENDED TREATMENT');
    expect(text).toContain('Resolves one weakness only: Unhandled negative amount.');
    expect(text).toContain('Simulated patch in the controlled Demo_Lab.');
    expect(text).not.toMatch(/\breal\b|secure|every finding/i);
  });

  it('renders only the Reset button while the dialog is closed', () => {
    const html = renderMarkup(
      <ResetControl patientLabel="Ledger" op={EMPTY_TREATMENT_OP} onConfirm={() => undefined} />,
    );
    expect(textOf(html)).toContain('Reset Patient');
    expect(textOf(html)).not.toContain('Confirm reset');
  });
});

describe('VerifyCurePanel', () => {
  const entry = {
    ...EMPTY_FINDING_CARE,
    verifications: [verificationView('FAIL'), verificationView('PASS')],
  };

  it('shows the latest PASS with evidence side by side, assertions, scope and NOT COVERED', () => {
    const html = renderMarkup(
      <VerifyCurePanel
        finding={PRIMARY}
        entry={entry}
        currentResetEpoch={0}
        testNameById={names}
        onVerify={() => undefined}
      />,
    );
    const text = textOf(html);
    expect(count(html, 'evidence-before')).toBe(1);
    expect(count(html, 'evidence-replay')).toBe(1);
    expect(count(html, 'evidence-baseline')).toBe(1);
    expect(count(html, 'evidence-mode')).toBe(3);
    expect(count(html, 'evidence-latency')).toBe(3);
    expect(text).toContain('Latency: 0.04 ms (in-process)');
    expect(text).not.toMatch(/(^|[^\d.])0 ms/);
    expect(text).toContain('CONTROLLED IN-PROCESS SIMULATION');
    expect(text).toContain('✓ PASS');
    expect(text).toContain('A PASS covers only the tested payload.');
    expect(count(html, 'assertion-row')).toBe(2);
    expect(text).toContain('Missing amount');
    expect(text).toContain('NOT COVERED BY THIS TREATMENT');
    expect(text).toContain('IMPROPER VALIDATION');
    expect(count(html, 'verify-attempt')).toBe(2);
    expect(text).toContain('Treatment active for this attempt: TREATED (version 1, reset epoch 0)');
    expect(text).toContain(
      'Treatment active for this attempt: VULNERABLE (version 0, reset epoch 0)',
    );
    expect(count(html, 'before-reset')).toBe(0);
    expect(html).not.toContain('<img src=x');
    expect(text).not.toMatch(/\breal\b|secure/i);
  });

  it('marks attempts from before the current reset epoch BEFORE RESET', () => {
    const html = renderMarkup(
      <VerifyCurePanel
        finding={PRIMARY}
        entry={entry}
        currentResetEpoch={1}
        testNameById={names}
        onVerify={() => undefined}
      />,
    );
    // The latest attempt detail plus both history items.
    expect(count(html, 'before-reset')).toBe(3);
    expect(textOf(html)).toContain('BEFORE RESET');
  });
});

describe('FindingsList care markers', () => {
  it('marks findings BEFORE RESET by epoch and states the treatment does not resolve others', () => {
    const view = completedView();
    const findings = [view.findings[0]!, OTHER];
    const html = renderMarkup(<FindingsList view={{ ...view, findings }} currentResetEpoch={1} />);
    expect(count(html, 'before-reset')).toBe(2);
    expect(count(html, 'not-resolved')).toBe(1);
    // Autopsy keys live on the finding charts and cards; the detail list has none.
    expect(count(html, 'open-autopsy')).toBe(0);
    expect(textOf(html)).toContain('The recommended treatment does not resolve this finding.');
  });
});
