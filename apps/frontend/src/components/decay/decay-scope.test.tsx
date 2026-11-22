import {
  DECAY_STAGES,
  DECAY_STAGE_TEXT,
  STAINED_HISTORY_NOTE,
  WARD_DECAY_STAGE_TEXT,
  deriveDecayStage,
  type DecayStage,
} from '@sanitarium/contracts';
import {
  renderMarkup,
  unescapeHtmlText,
} from '@/components/examination/__fixtures__/static-markup';
import { trackStage, wardDecayStage, type StageTrack } from '@/lib/decay/stage-announcement';
import { STAGE_COLOR_SETS } from '@/theme/stage-color-sets';
import { DecayScope } from './DecayScope';
import { RESET_STAGE_NOTE } from './StageSignPlate';

// DecayScope and stage texts (task 5.26, design 4.3.8.1).

function textOf(markup: string): string {
  const noStyle = markup.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '');
  return unescapeHtmlText(noStyle.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
}

const room = (stage: DecayStage, reset = false) =>
  renderMarkup(
    <DecayScope
      scope="room"
      stage={stage}
      patientLabel="Ledger / Transfer"
      viewKey="p1"
      isView
      reset={reset}
    >
      <p>content</p>
    </DecayScope>,
  );

describe('DecayScope', () => {
  it.each(DECAY_STAGES)('%s Room: attribute, --sc-* variables and h2 stage text', (stage) => {
    const html = room(stage);
    expect(html).toContain(`data-decay-stage="${stage}"`);
    expect(html).toMatch(/class="sc-room/);
    expect(html).toContain(`--sc-room:${STAGE_COLOR_SETS[stage].room}`);
    expect(html).toMatch(new RegExp(`<h2[^>]*>${DECAY_STAGE_TEXT[stage]}</h2>`));
    expect(textOf(html).includes(STAINED_HISTORY_NOTE)).toBe(stage === 'STAINED');
    expect(textOf(html)).toContain('content');
  });

  it.each(DECAY_STAGES)('%s ward shows the ward text', (stage) => {
    const html = renderMarkup(<DecayScope scope="ward" stage={stage} viewKey="ward" isView />);
    expect(html).toMatch(new RegExp(`<h2[^>]*>${WARD_DECAY_STAGE_TEXT[stage]}</h2>`));
  });

  it('an effective reset shows STERILE with the history-preserved text', () => {
    const text = textOf(room('STERILE', true));
    expect(text).toContain('ROOM CONDITION: STERILE');
    expect(text).toContain(RESET_STAGE_NOTE);
    expect(textOf(room('STERILE'))).not.toContain(RESET_STAGE_NOTE);
  });
});

describe('stage announcements', () => {
  const step = (prev: StageTrack | null, stage: DecayStage, key = 'p1') =>
    trackStage(prev, { key, stage }, 'Ledger / Transfer');

  it('the first settled stage of a view is not announced', () => {
    expect(step(null, 'DARK').announcement).toBeNull();
  });

  it('announces each change once', () => {
    let track: StageTrack | null = null;
    const said: string[] = [];
    for (const stage of ['STERILE', 'DARK', 'DARK', 'STAINED', 'STERILE'] as const) {
      const r = step(track, stage);
      track = r.track;
      if (r.announcement !== null) said.push(r.announcement);
    }
    expect(said).toEqual([
      'Ledger room condition: dark',
      'Ledger room condition: stained',
      'Ledger room condition: sterile',
    ]);
  });

  it('a no-op reset (same stage) gives no announcement', () => {
    const before = step(null, 'STERILE').track;
    expect(step(before, 'STERILE').announcement).toBeNull();
  });

  it('a different view is a new baseline, and the ward text is used without a label', () => {
    expect(step({ key: 'p2', stage: 'STERILE' }, 'DARK').announcement).toBeNull();
    expect(
      trackStage({ key: 'ward', stage: 'STERILE' }, { key: 'ward', stage: 'DIMMING' }, null)
        .announcement,
    ).toBe('Ward condition: dimming');
  });
});

describe('wardDecayStage', () => {
  it('is the worst loaded Patient stage and unsettled while a reading is missing', () => {
    expect(
      wardDecayStage([{ state: 'IDLE' }, { state: 'FLATLINE' }, { state: 'RECOVERED' }]),
    ).toEqual({ stage: 'DARK', settled: true });
    expect(wardDecayStage([{ state: 'ADVERSE' }, null, { state: 'STABLE' }])).toEqual({
      stage: deriveDecayStage({ state: 'ADVERSE' }),
      settled: false,
    });
  });
});
