import fc from 'fast-check';
import { isStorableText } from '@sanitarium/contracts';
import { completedView } from '@/lib/examination/__fixtures__/examination';
import { escapeHtmlText, renderMarkup } from './__fixtures__/static-markup';
import { ExecutionResultsView } from './ExecutionResultsView';
import { FindingsList } from './FindingsList';

// Approach: render the actual components twice with the same tree, once with generated
// untrusted strings and once with inert placeholders. Substituting each placeholder by the
// HTML-text encoding of its string (independent oracle in escapeHtmlText) must give exactly
// the untrusted markup: the strings add text only, never an element or an attribute.

/** Markup, script, event handlers, entities, Markdown and Unicode fragments. */
const DANGEROUS = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '<svg onload=alert(1)>',
  '<a href="javascript:alert(1)">open</a>',
  '<iframe srcdoc="<b>x</b>"></iframe>',
  '" onmouseover="alert(1)',
  "' onfocus='alert(1)' autofocus='",
  '</pre><b>bold</b><pre>',
  '</td></tr><tr><td>cell',
  '<style>*{display:none}</style>',
  '<!-- note -->',
  '<![CDATA[x]]>',
  '&lt;script&gt;',
  '&amp;&quot;&#x27;&#60;b&#62;',
  '**bold** _em_ [link](javascript:alert(1))',
  '# Heading\n- item',
  '```html\n<b>code</b>\n```',
  '{{constructor.constructor("alert(1)")()}}',
  '${alert(1)}',
  '\u202eevil\u202c',
  '\u200b\u00a0\ufeff',
  '😀 𝔘𝔫𝔦 é ñ',
  '\n',
  '\t',
];

const fragment: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom(...DANGEROUS) },
  {
    weight: 1,
    arbitrary: fc.string({
      unit: fc.constantFrom('<', '>', '&', '"', "'", '/', '=', ' ', 'a', 'on', ';', '#'),
      minLength: 1,
      maxLength: 12,
    }),
  },
  {
    weight: 1,
    arbitrary: fc.string({ unit: 'grapheme', minLength: 1, maxLength: 8 }).filter(isStorableText),
  },
);

/** Non-empty storable string of at most `maxUnits` UTF-16 code units (cut at a code point). */
function untrusted(maxUnits: number): fc.Arbitrary<string> {
  return fc.array(fragment, { minLength: 1, maxLength: 6 }).map((parts) => {
    let out = '';
    for (const char of parts.join('')) {
      if (out.length + char.length > maxUnits) break;
      out += char;
    }
    return out.length === 0 ? '<' : out;
  });
}

// Fields rendered by ExecutionResultsView and FindingsList (field limits from the contracts).
const textsArb = fc.record({
  names: fc.tuple(untrusted(80), untrusted(80), untrusted(80)),
  aiNotes: fc.tuple(untrusted(300), untrusted(300), untrusted(300)),
  bodies: fc.tuple(untrusted(400), untrusted(400), untrusted(400)), // baseline + 2 results
  stacks: fc.tuple(untrusted(400), untrusted(400)),
  interpretations: fc.tuple(untrusted(800), untrusted(800)),
  excerpts: fc.tuple(untrusted(1024), untrusted(1024)),
});
type Texts = typeof textsArb extends fc.Arbitrary<infer T> ? T : never;

/** Fields rendered inside <pre>; HTML drops one leading newline there, so React adds one. */
const PRE_FIELDS = new Set<keyof Texts>([
  'aiNotes',
  'bodies',
  'stacks',
  'interpretations',
  'excerpts',
]);

function viewWith(texts: Texts) {
  const base = completedView();
  return completedView({
    baseline: { ...base.baseline!, body: texts.bodies[0] },
    testCases: base.testCases.map((t) => ({
      ...t,
      name: texts.names[t.ordinal - 1],
      aiNote: texts.aiNotes[t.ordinal - 1],
    })),
    results: base.results.map((r, i) => ({
      ...r,
      body: texts.bodies[i + 1],
      stackTrace: texts.stacks[i],
    })),
    findings: base.findings.map((f, i) => ({
      ...f,
      aiInterpretation: texts.interpretations[i],
      actual: { ...f.actual, bodyExcerpt: texts.excerpts[i] },
    })),
  });
}

function placeholders(texts: Texts): Texts {
  let n = 0;
  const slot = () => `QZSLOT${String(n++).padStart(2, '0')}QZ`;
  const map = <T extends readonly string[]>(xs: T) => xs.map(() => slot()) as unknown as T;
  return {
    names: map(texts.names),
    aiNotes: map(texts.aiNotes),
    bodies: map(texts.bodies),
    stacks: map(texts.stacks),
    interpretations: map(texts.interpretations),
    excerpts: map(texts.excerpts),
  };
}

function render(texts: Texts): string {
  const view = viewWith(texts);
  return renderMarkup(
    <>
      <ExecutionResultsView view={view} />
      <FindingsList view={view} />
    </>,
  );
}

const ELEMENT_START = /<[a-zA-Z!/]/g;

// Feature: sanitarium-chaos, Property 38: Untrusted text renders as text
// **Validates: Requirements 16.5**
describe('Property 38: Untrusted text renders as text', () => {
  it('bodies, stacks, AI notes, AI interpretations and test names add only escaped text to the markup', () => {
    fc.assert(
      fc.property(textsArb, (texts) => {
        const slots = placeholders(texts);
        const actual = render(texts);
        let expected = render(slots);

        for (const field of Object.keys(texts) as (keyof Texts)[]) {
          (texts[field] as readonly string[]).forEach((text, i) => {
            const slot = slots[field][i]!;
            expect(expected).toContain(slot); // every field is rendered
            const lead = PRE_FIELDS.has(field) && text.startsWith('\n') ? '\n' : '';
            const encoded = lead + escapeHtmlText(text);
            expected = expected.replaceAll(slot, () => encoded); // function: no `$` patterns
          });
        }

        expect(actual).toBe(expected);
        expect(actual.match(ELEMENT_START)?.length).toBe(
          render(slots).match(ELEMENT_START)?.length,
        );
      }),
      { numRuns: 100 },
    );
  });
});
