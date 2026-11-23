import type { ReactElement } from 'react';
import { DECAY_STAGES, FailureClass, type DecayStage, type EkgState } from '@sanitarium/contracts';
import {
  renderMarkup,
  unescapeHtmlText,
} from '@/components/examination/__fixtures__/static-markup';
import { STAGE_DECORATIONS } from './decorations/decor';
import { Smears } from './decorations/Smears';
import { Stains } from './decorations/Stains';
import { VentSlats } from './decorations/VentSlats';
import { Vignette } from './decorations/Vignette';
import { MorgueDrawerFrame } from './MorgueDrawerFrame';
import { FindingStamp, PatientStamp, STAMP_ROTATION_DEG } from './Stamp';
import { ToeTag } from './ToeTag';

// Decay decorations (task 5.27, design 4.3.8.2).

function textOf(markup: string): string {
  const noStyle = markup.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '');
  return unescapeHtmlText(noStyle.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

/** Opening tags of every decoration element in the markup. */
function decorTags(markup: string): string[] {
  return markup.match(/<[a-z]+ [^>]*data-decor="[^"]+"[^>]*>/g) ?? [];
}

const allDecorations = (stage: DecayStage): ReactElement => (
  <div>
    <VentSlats stage={stage} />
    <Stains stage={stage} side="left" />
    <Stains stage={stage} side="right" />
    <Smears stage={stage} placement="room" side="left" />
    <Smears stage={stage} placement="room" side="right" />
    <Smears stage={stage} placement="casing-bezel" />
    <Vignette stage={stage} />
  </div>
);

// Only decorations that read clearly: vent slats, stains, smears, vignette (no casing badge,
// no casing-corner oval, no punched paper-margin holes, no morgue-drawer handle graphic).
const EXPECTED: Readonly<Record<DecayStage, readonly string[]>> = {
  STERILE: ['vent-slats'],
  STAINED: ['vent-slats', 'stains'],
  DIMMING: ['vent-slats', 'stains', 'vignette'],
  DARK: ['vent-slats', 'stains', 'smears', 'vignette'],
};

describe('decorations per stage', () => {
  it.each(DECAY_STAGES)('%s draws exactly its table row', (stage) => {
    const html = renderMarkup(allDecorations(stage));
    const kinds = new Set(decorTags(html).map((tag) => /data-decor="([^"]+)"/.exec(tag)![1]));
    expect([...kinds].sort()).toEqual([...EXPECTED[stage]].sort());
  });

  it('vignette alpha is 0.45 in DIMMING and 0.70 in DARK', () => {
    expect(STAGE_DECORATIONS.DIMMING.vignette).toBe(0.45);
    expect(STAGE_DECORATIONS.DARK.vignette).toBe(0.7);
    expect(renderMarkup(<Vignette stage="DARK" />)).toContain('rgba(0, 0, 0, 0.7) 100%');
  });

  it.each(DECAY_STAGES)('%s: every decoration is hidden, inert and carries no text', (stage) => {
    const html = renderMarkup(
      <div>
        {allDecorations(stage)}
        <MorgueDrawerFrame>
          <p>report</p>
        </MorgueDrawerFrame>
      </div>,
    );
    const tags = decorTags(html);
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) {
      expect(tag).toContain('aria-hidden="true"');
      expect(tag).toMatch(/pointer-events:none/);
    }
    expect(textOf(html)).toBe('report');
    // The morgue-drawer frame is a border only.
    expect(renderMarkup(<MorgueDrawerFrame>x</MorgueDrawerFrame>)).not.toContain('data-decor');
  });

  it.each(DECAY_STAGES)('%s: room decorations are out of the layout flow', (stage) => {
    for (const tag of decorTags(renderMarkup(allDecorations(stage)))) {
      expect(tag).toMatch(/position:absolute/);
    }
  });
});

describe('textured decorations (task 5.10)', () => {
  it.each(['STAINED', 'DARK'] as const)(
    '%s: every filter reference is defined and static',
    (stage) => {
      const html = renderMarkup(allDecorations(stage));
      const refs = [...html.matchAll(/filter="url\(#([^)]+)\)"/g)].map((match) => match[1]);
      expect(refs.length).toBeGreaterThan(0);
      for (const id of refs) {
        expect(id).toMatch(/^[A-Za-z0-9_-]+$/);
        expect(html).toContain(`<filter id="${id}"`);
      }
      expect(new Set(refs).size).toBe(refs.length);
      expect(html).not.toMatch(/<animate|animation/);
    },
  );
});

describe('toe tag and stamps', () => {
  const states: EkgState[] = ['IDLE', 'STABLE', 'ADVERSE', 'FLATLINE', 'RECOVERED'];

  it.each(states)('toe tag and Patient stamp only while FLATLINE (%s)', (state) => {
    const tag = renderMarkup(<ToeTag ekgState={state} />);
    const stamp = renderMarkup(<PatientStamp ekgState={state} />);
    if (state === 'FLATLINE') {
      expect(textOf(tag)).toBe('FLATLINE RECORDED');
      expect(textOf(stamp)).toBe('FLATLINE RECORDED');
      // The tag text is exposed; only the string graphic is hidden.
      expect(tag).not.toMatch(/data-testid="toe-tag"[^>]*aria-hidden/);
      expect(decorTags(tag)).toHaveLength(1);
      // It hangs off the card edge, out of the content flow.
      expect(tag).toMatch(/position:absolute/);
    } else {
      expect(tag).toBe('');
      expect(stamp).toBe('');
    }
  });

  it.each([
    ['UNEXPECTED_CRASH', 'UNHANDLED SERVER ERROR OBSERVED'],
    ['POTENTIAL_SECURITY_ISSUE', 'POTENTIAL SECURITY ISSUE'],
    ['IMPROPER_VALIDATION', 'IMPROPER VALIDATION'],
    ['SUSPICIOUS_ACCEPTANCE', 'SUSPICIOUS ACCEPTANCE'],
  ] as const)('finding stamp for %s names only that class', (failureClass, text) => {
    const html = renderMarkup(<FindingStamp failureClass={failureClass} />);
    expect(textOf(html)).toBe(text);
    expect(html).not.toContain('aria-hidden');
  });

  it('no stamp for VALID_REJECTION', () => {
    expect(renderMarkup(<FindingStamp failureClass="VALID_REJECTION" />)).toBe('');
    expect(FailureClass.options).toHaveLength(5);
  });

  it('stamps are at least 14 px bold uppercase and rotated at most 4 degrees', () => {
    const html = renderMarkup(<FindingStamp failureClass="UNEXPECTED_CRASH" />);
    expect(html).toMatch(/font-size:14px/);
    expect(html).toMatch(/font-weight:700/);
    expect(html).toMatch(/text-transform:uppercase/);
    expect(Math.abs(STAMP_ROTATION_DEG)).toBeLessThanOrEqual(4);
  });
});
