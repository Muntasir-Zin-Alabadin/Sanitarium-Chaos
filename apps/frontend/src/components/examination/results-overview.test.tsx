import { autopsyView } from '@/lib/care/__fixtures__/care';
import { completedView } from '@/lib/examination/__fixtures__/examination';
import { renderMarkup, unescapeHtmlText } from './__fixtures__/static-markup';
import { ResultsOverview, type ResultsOverviewProps } from './ResultsOverview';

function textOf(markup: string): string {
  const noStyle = markup.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '');
  return unescapeHtmlText(noStyle.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
}

const noop = () => undefined;
const base = completedView();
const [primaryFinding, rejection] = base.findings as [
  (typeof base.findings)[0],
  (typeof base.findings)[0],
];

function render(props: Partial<ResultsOverviewProps> = {}): string {
  return renderMarkup(
    <ResultsOverview
      view={base}
      currentResetEpoch={0}
      onAutopsyKey={noop}
      onContinue={noop}
      {...props}
    />,
  );
}

function tagOf(html: string, testId: string): string {
  const at = html.indexOf(`data-testid="${testId}"`);
  return html.slice(html.lastIndexOf('<', at), html.indexOf('>', at) + 1);
}

describe('ResultsOverview', () => {
  it('collapsed view: label line, primary chart, folded rejections, no primary key', () => {
    const html = render();
    const text = textOf(html);
    expect(text).toContain('DETERMINISTIC FALLBACK (reason: not configured)');
    expect(text).toContain('CONTROLLED IN-PROCESS SIMULATION');
    expect(text).toContain('1 NOT EXECUTED');
    expect(text).toContain('Primary finding: the one treatable weakness Negative amount');
    expect(text).toContain('PERFORM AUTOPSY');
    expect(text).not.toMatch(/shown below/i);
    expect(text).toContain('UNHANDLED SERVER ERROR OBSERVED');
    expect(text).toContain('1 test rejected correctly');
    expect(html).not.toContain('data-key="primary"');
    // Details are collapsed: the full table is not rendered yet.
    expect(html).not.toContain('data-testid="execution-results"');
    expect(html).not.toContain('Missing amount');
  });

  it('every required label is present in the collapsed or the detail view', () => {
    const interrupted = textOf(
      render({ view: completedView({ status: 'INTERRUPTED' }), currentResetEpoch: 1 }),
    );
    expect(interrupted).toContain('EXAMINATION INTERRUPTED: 2 completed, 1 not executed');
    expect(interrupted).toContain('BEFORE RESET');
    const aborted = textOf(render({ view: completedView({ status: 'ABORTED_TIMEOUT' }) }));
    expect(aborted).toContain('EXAMINATION ABORTED: TIME LIMIT EXCEEDED');
    const failedHtml = render({
      view: completedView({
        status: 'BASELINE_FAILED',
        generation: undefined,
        plannedCount: 0,
        executedCount: 0,
        notExecutedCount: 0,
        testCases: [],
        results: [],
        findings: [],
      }),
    });
    expect(textOf(failedHtml)).toContain('BASELINE_FAILED');
    expect(textOf(failedHtml)).toContain('CONTINUE EXAMINATION');
    expect(tagOf(failedHtml, 'overview-continue')).toContain('data-key="secondary"');
    expect(textOf(failedHtml)).toContain(
      'The tested payloads did not reproduce the primary weakness.',
    );
    const details = textOf(render({ defaultDetailsOpen: true }));
    for (const label of [
      'Execution results',
      'Findings',
      'NOT EXECUTED',
      'DETERMINISTIC FALLBACK',
      'CONTROLLED IN-PROCESS SIMULATION',
      'VALID REJECTION',
      'Missing amount',
    ]) {
      expect(details).toContain(label);
    }
  });

  it('short cards: test name title, chip only, NOT COVERED line, no Verify Cure key', () => {
    const view = completedView({
      findings: [primaryFinding, { ...rejection, failureClass: 'IMPROPER_VALIDATION' }],
    });
    const html = render({
      view,
      careByFinding: {
        [primaryFinding.id]: { autopsy: autopsyView(), verifications: [], notCovered: null },
      },
      inactive: true,
    });
    const card = html.slice(html.indexOf('>', html.indexOf('data-testid="short-card"')) + 1);
    const text = textOf(card);
    expect(text.trim().startsWith('Missing amount')).toBe(true);
    expect(text).toContain('IMPROPER VALIDATION');
    expect(text).toContain('NOT COVERED BY THIS TREATMENT');
    expect(text).toContain('This Patient has one treatable weakness: Negative amount.');
    expect(card).not.toContain('data-testid="stamp"');
    expect(html).toContain('data-testid="stamp"');
    expect(html).not.toContain('short-card-verify');
    expect(html).not.toContain('rejected correctly');
    for (const id of ['short-card-autopsy', 'primary-autopsy-key']) {
      const tag = tagOf(html, id);
      expect(tag).toContain('data-key="secondary"');
      expect(tag).toContain('aria-disabled="true"');
    }
    // With a recorded report the primary key toggles the inline drawer.
    expect(tagOf(html, 'primary-autopsy-key')).toContain('aria-expanded="false"');
    expect(textOf(html)).toContain('OPEN AUTOPSY');
  });

  it('renders the open Autopsy drawer directly under its chart, before the other findings', () => {
    const view = completedView({
      findings: [primaryFinding, { ...rejection, failureClass: 'IMPROPER_VALIDATION' }],
    });
    const html = render({
      view,
      careByFinding: {
        [primaryFinding.id]: { autopsy: autopsyView(), verifications: [], notCovered: null },
      },
      openAutopsyIds: new Set([primaryFinding.id]),
      renderAutopsy: (id) => <p data-testid="drawer-body">{id}</p>,
      afterPrimary: <p data-testid="care-slot">care</p>,
    });
    expect(tagOf(html, 'primary-autopsy-key')).toContain('aria-expanded="true"');
    expect(textOf(html)).toContain('CLOSE AUTOPSY');
    const order = ['primary-chart', 'autopsy-drawer', 'care-slot', 'short-card', 'show-details'];
    const positions = order.map((id) => html.indexOf(`data-testid="${id}"`));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('a pending Autopsy shows the busy label with aria-busy and stays focusable', () => {
    const html = render({
      careByFinding: {
        [primaryFinding.id]: {
          autopsy: null,
          verifications: [],
          notCovered: null,
          pending: 'autopsy',
        },
      },
    });
    const tag = tagOf(html, 'primary-autopsy-key');
    expect(tag).toContain('aria-busy="true"');
    expect(tag).not.toContain(' disabled');
    expect(textOf(html)).toContain('PERFORMING AUTOPSY…');
  });

  it('AI labels: per-test source, AI NOTE (UNTRUSTED), discard count and discard log', () => {
    const aiCases = base.testCases.map((t) => ({
      ...t,
      source: 'AI_GENERATED' as const,
      aiNote: 'Model note <b>x</b>',
    }));
    const view = completedView({
      generation: {
        source: 'MIXED',
        discards: [
          { ordinal: 2, reason: 'unknown_property' },
          { ordinal: 4, reason: 'some_new_code' },
        ],
      },
      testCases: aiCases,
      findings: [primaryFinding, { ...rejection, failureClass: 'IMPROPER_VALIDATION' }],
    });
    const collapsed = textOf(render({ view }));
    expect(collapsed).toContain('AI GENERATED + DETERMINISTIC FALLBACK');
    expect(collapsed).not.toContain('(reason:');
    expect(collapsed).toContain('2 AI ITEMS DISCARDED');
    expect(collapsed).toContain('AI NOTE (UNTRUSTED) Model note <b>x</b>');
    expect(collapsed).toContain('Source: AI GENERATED');
    const details = textOf(render({ view, defaultDetailsOpen: true }));
    expect(details).toContain('AI item 3: unexpected property');
    expect(details).toContain('AI item 5: failed validation');
    expect(details).not.toContain('some_new_code');
    expect(details).not.toContain('unknown_property');
  });

  it('folded line omitted at zero rejections', () => {
    const view = completedView({ findings: [primaryFinding] });
    expect(render({ view })).not.toContain('data-testid="rejections-toggle"');
  });

  it('Show details and the folded line are native buttons with aria-expanded (keyboard)', () => {
    const closed = render();
    const toggle = tagOf(closed, 'show-details');
    expect(toggle.startsWith('<button')).toBe(true);
    expect(toggle).toContain('type="button"');
    expect(toggle).toContain('aria-expanded="false"');
    expect(toggle).not.toContain('tabindex="-1"');
    const controls = /aria-controls="([^"]+)"/.exec(toggle)?.[1];
    expect(controls).toBeDefined();
    expect(closed).toContain(`id="${controls}"`);
    const open = render({ defaultDetailsOpen: true, defaultRejectionsOpen: true });
    expect(tagOf(open, 'show-details')).toContain('aria-expanded="true"');
    expect(tagOf(open, 'rejections-toggle')).toContain('aria-expanded="true"');
    expect(tagOf(closed, 'rejections-toggle')).toContain('aria-expanded="false"');
    expect(open).toContain('data-testid="execution-results"');
    expect(open).toContain('data-testid="findings-list"');
  });
});
