import { deriveJourneyStep, type JourneyInput, type JourneyStep } from '@sanitarium/contracts';
import {
  renderMarkup,
  unescapeHtmlText,
} from '@/components/examination/__fixtures__/static-markup';
import { JourneyStepBar, journeyStepLabels } from './JourneyStepBar';

function textOf(markup: string): string {
  const noStyle = markup.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '');
  return unescapeHtmlText(noStyle.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
}

const view = (step: JourneyStep, label: string) => ({
  step,
  label,
  text: `Step ${step} of 7: ${label}`,
  action: 'START_EXAMINATION' as const,
  actionDisabled: false,
});

describe('JourneyStepBar', () => {
  it.each(journeyStepLabels(true).map((label, i) => [i + 1, label] as const))(
    'renders step %i (%s) as text and marks it aria-current',
    (step, label) => {
      const html = renderMarkup(
        <JourneyStepBar
          placement="room"
          journey={view(step as JourneyStep, label)}
          primaryIsCrash
        />,
      );
      expect(html).toMatch(/<nav [^>]*aria-label="Journey"/);
      expect(textOf(html)).toContain(`Step ${step} of 7: ${label}`);
      expect(html.split('data-testid="journey-step"').length - 1).toBe(7);
      expect(html.split('aria-current="step"').length - 1).toBe(1);
      const current = html.slice(html.indexOf('aria-current="step"'));
      expect(textOf(current)).toContain(`${step}. ${label}`);
    },
  );

  it('Profile/Update step 3 reads "Finding recorded"', () => {
    const input: JourneyInput = {
      latestTerminal: {
        status: 'COMPLETED',
        resetEpoch: 0,
        findings: [{ id: 'f1', isPrimary: true, failureClass: 'POTENTIAL_SECURITY_ISSUE' }],
      },
      primaryAutopsyExists: false,
      verifications: [],
      treatment: { state: 'VULNERABLE', version: 0, resetEpoch: 0 },
      ekg: { state: 'ADVERSE' },
      primaryIsCrash: false,
      running: false,
    };
    const html = renderMarkup(
      <JourneyStepBar placement="room" journey={deriveJourneyStep(input)} primaryIsCrash={false} />,
    );
    expect(textOf(html)).toContain('Step 3 of 7: Finding recorded');
    expect(textOf(html)).not.toContain('Crash found');
  });

  it('the ward shows "Step 1 of 7: Admit"', () => {
    const html = renderMarkup(<JourneyStepBar placement="ward" />);
    expect(textOf(html)).toContain('Step 1 of 7: Admit');
    const current = html.slice(html.indexOf('aria-current="step"'));
    expect(textOf(current)).toContain('1. Admit');
  });
});
