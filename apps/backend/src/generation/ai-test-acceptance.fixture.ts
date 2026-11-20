// Test support: generators of model test output for Properties 1 to 3. Excluded from the
// build. Items mix valid, invalid, oversized, over-nested and duplicate cases.
import { TestCategory } from '@sanitarium/contracts';
import fc from 'fast-check';

const fieldArb = fc.constantFrom('username', 'password', 'amount', 'memo', 'role', 'bio', 'x');
const scalarArb = fc.oneof(
  fc.string({ maxLength: 12 }),
  fc.integer({ min: -1000, max: 1000 }),
  fc.boolean(),
  fc.constant(null),
);

/** A small plain-object payload within every limit. */
export const smallPayloadArb: fc.Arbitrary<Record<string, unknown>> = fc.dictionary(
  fieldArb,
  fc.oneof(
    scalarArb,
    fc.array(scalarArb, { maxLength: 3 }),
    fc.dictionary(fieldArb, scalarArb, { maxKeys: 2 }),
  ),
  { maxKeys: 4 },
);

function nest(depth: number): unknown {
  let value: unknown = 1;
  for (let i = 0; i < depth; i += 1) value = { n: value };
  return value;
}

const textArb = fc.string({ minLength: 1, maxLength: 40 });

export const validItemArb = fc
  .record({
    category: fc.constantFrom(...TestCategory.options),
    name: textArb,
    purpose: fc.string({ maxLength: 60 }),
    securityConcern: fc.string({ maxLength: 60 }),
    payloadJson: smallPayloadArb.map((p) => JSON.stringify(p)),
    aiNote: fc.option(fc.string({ maxLength: 80 }), { nil: undefined }),
  })
  .map((item) => (item.aiNote === undefined ? withoutKey(item, 'aiNote') : item));

/** A copy of an object without one key. */
export function withoutKey<T extends object, K extends keyof T & string>(
  value: T,
  key: K,
): Omit<T, K> {
  return Object.fromEntries(Object.entries(value).filter(([k]) => k !== key)) as Omit<T, K>;
}

/** Payload JSON text that breaks one acceptance rule. */
const badPayloadJsonArb = fc.oneof(
  fc.constant('{"a":"' + 'x'.repeat(2049) + '"}'), // string too long
  fc.constant(JSON.stringify({ a: 'x'.repeat(2040), b: 'y'.repeat(2040), c: 'z'.repeat(40) })), // > 4096 bytes
  fc.integer({ min: 6, max: 9 }).map((d) => JSON.stringify(nest(d))), // too deep
  fc
    .integer({ min: 21, max: 30 })
    .map((n) => JSON.stringify({ a: Array.from({ length: n }, () => 0) })),
  fc.constantFrom('[1,2]', '"text"', '42', 'null', '{oops', '{"n":1e999}'),
);

/** One raw item: mostly valid, otherwise broken in one way. */
export const rawItemArb: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 6, arbitrary: validItemArb },
  {
    weight: 1,
    arbitrary: fc
      .tuple(
        validItemArb,
        fc.constantFrom('expectedOutcome', 'url', 'method', 'headers', 'statusCode'),
        fc.jsonValue(),
      )
      .map(([item, key, value]) => ({ ...item, [key]: value })),
  },
  {
    weight: 1,
    arbitrary: fc
      .tuple(validItemArb, badPayloadJsonArb)
      .map(([item, payloadJson]) => ({ ...item, payloadJson })),
  },
  {
    weight: 1,
    arbitrary: fc.oneof(
      validItemArb.map((item) => ({ ...item, category: 'NOT_A_CATEGORY' })),
      validItemArb.map((item) => ({ ...item, name: '' })),
      validItemArb.map((item) => ({ ...item, name: 'n'.repeat(81) })),
      validItemArb.map((item) => withoutKey(item, 'payloadJson')),
      fc.jsonValue(),
    ),
  },
  {
    weight: 1,
    arbitrary: validItemArb.map((item) => ({
      ...item,
      payloadJson: '{"__proto__":{"polluted":true},"a":1}',
    })),
  },
);

/** Raw model output: mostly a valid envelope with duplicates mixed in. */
export const rawOutputArb: fc.Arbitrary<unknown> = fc.oneof(
  {
    weight: 8,
    arbitrary: fc.array(rawItemArb, { maxLength: 14 }).chain((items) =>
      fc
        .array(fc.nat({ max: Math.max(0, items.length - 1) }), {
          maxLength: items.length === 0 ? 0 : 4,
        })
        .map((dups) => ({ testCases: [...items, ...dups.map((i) => items[i])] })),
    ),
  },
  {
    // A full-coverage AI set (one valid item per category) plus noise items.
    weight: 3,
    arbitrary: fc
      .tuple(
        fc.tuple(
          ...TestCategory.options.map((category) =>
            validItemArb.map((item) => ({
              ...item,
              category,
              // A distinct key per category keeps the nine payloads from deduplicating.
              payloadJson: JSON.stringify({
                ...(JSON.parse(item.payloadJson) as object),
                probe: category,
              }),
            })),
          ),
        ),
        fc.array(rawItemArb, { maxLength: 5 }),
      )
      .chain(([full, noise]) =>
        fc.shuffledSubarray([...full, ...noise], { minLength: full.length + noise.length }),
      )
      .map((testCases) => ({ testCases })),
  },
  {
    weight: 1,
    arbitrary: fc.oneof(
      fc.jsonValue(),
      fc.array(validItemArb, { maxLength: 3 }).map((testCases) => ({ testCases, extra: true })),
      fc.array(validItemArb, { minLength: 21, maxLength: 22 }).map((testCases) => ({ testCases })),
    ),
  },
);
