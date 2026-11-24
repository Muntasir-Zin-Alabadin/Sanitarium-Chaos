import type { JourneyAction, JourneyStep, JourneyView } from '@sanitarium/contracts';
import {
  renderMarkup,
  unescapeHtmlText,
} from '@/components/examination/__fixtures__/static-markup';
import { nextStepText } from '@/lib/journey/summaries';
import { EMPTY_TREATMENT_OP } from '@/state/store';
import { StepActionPanel } from './StepActionPanel';

function textOf(markup: string): string {
  const noStyle = markup.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '');
  return unescapeHtmlText(noStyle.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
}

const count = (html: string, needle: string) => html.split(needle).length - 1;

const cases: [JourneyStep, JourneyAction, string][] = [
  [1, 'START_EXAMINATION', 'START EXAMINATION'],
  [2, 'CONTINUE_EXAMINATION', 'CONTINUE EXAMINATION'],
  [2, 'NEW_EXAMINATION', 'NEW EXAMINATION'],
  [3, 'AUTOPSY', 'PERFORM AUTOPSY'],
  [4, 'APPLY_TREATMENT', 'APPLY RECOMMENDED TREATMENT'],
  [5, 'VERIFY_CURE', 'VERIFY CURE'],
  [6, 'VERIFY_CURE', 'VERIFY CURE'],
  [7, 'RESET_PATIENT', 'RESET PATIENT'],
];

function panel(step: JourneyStep, action: JourneyAction, running = false, busy = false): string {
  const journey: JourneyView = {
    step,
    label: 'x',
    text: `Step ${step} of 7: x`,
    action,
    actionDisabled: running,
  };
  return renderMarkup(
    <StepActionPanel
      journey={journey}
      summary="Synthetic summary sentence."
      next={nextStepText(action, 'UNEXPECTED_CRASH')}
      busy={busy}
      patientLabel="Ledger"
      op={EMPTY_TREATMENT_OP}
      onAction={() => undefined}
      onReset={() => undefined}
      onNewExamination={() => undefined}
    />,
  );
}

describe('StepActionPanel', () => {
  it.each(cases)('step %i %s: one primary key labeled %s', (step, action, label) => {
    const html = panel(step, action);
    expect(count(html, 'data-key="primary"')).toBe(1);
    const at = html.indexOf('data-key="primary"');
    const primary = html.slice(html.indexOf('>', at) + 1);
    expect(textOf(primary).trimStart().startsWith(label)).toBe(true);
    expect(textOf(html)).toContain('Synthetic summary sentence.');
    expect(textOf(html)).toContain(`Next: ${label} to `);
    expect(textOf(html)).not.toContain('EXAMINATION IN PROGRESS');
    // Step 7 offers a secondary new Examination; on steps 1 to 6 Reset Patient is a
    // secondary key at the end of the Room, not in this panel.
    if (step === 7) {
      expect(count(html, 'data-testid="step-new-examination"')).toBe(1);
    } else {
      expect(count(html, 'data-key="secondary"')).toBe(0);
      expect(textOf(html)).not.toContain('Reset Patient');
    }
  });

  it('says what PERFORM AUTOPSY does next', () => {
    expect(textOf(panel(3, 'AUTOPSY'))).toContain('Next: PERFORM AUTOPSY to see why it crashed.');
  });

  it.each([
    [3, 'AUTOPSY', 'PERFORMING AUTOPSY…'],
    [4, 'APPLY_TREATMENT', 'APPLYING TREATMENT…'],
    [5, 'VERIFY_CURE', 'VERIFYING…'],
  ] as const)('step %i busy: %s key reads %s with aria-busy, focusable', (step, action, label) => {
    const html = panel(step, action, false, true);
    const at = html.indexOf('data-key="primary"');
    const tag = html.slice(html.lastIndexOf('<button', at), html.indexOf('>', at) + 1);
    expect(tag).toContain('aria-busy="true"');
    expect(tag).toContain('aria-disabled="true"');
    expect(tag).not.toMatch(/\sdisabled=""/);
    expect(tag).not.toContain('tabindex="-1"');
    expect(textOf(html.slice(at))).toContain(label);
    expect(textOf(html)).not.toContain('EXAMINATION IN PROGRESS');
  });

  it('while running, the primary key stays focusable with aria-disabled and the notice', () => {
    for (const [step, action] of cases) {
      const html = panel(step, action, true);
      const key = html.slice(html.lastIndexOf('<button', html.indexOf('data-key="primary"')));
      const tag = key.slice(0, key.indexOf('>'));
      expect(tag).toContain('aria-disabled="true"');
      expect(tag).not.toMatch(/\sdisabled=""/);
      expect(tag).not.toContain('tabindex="-1"');
      expect(textOf(html)).toContain('EXAMINATION IN PROGRESS');
    }
  });
});
