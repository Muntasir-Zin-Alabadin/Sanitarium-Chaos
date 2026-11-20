// acceptAiTests (design 3.7.3; Req 8.2 to 8.7, 8.9 to 8.12, 10.1, 10.2, 10.5, 10.6, 10.8).
//
// Pure. Model output is untrusted data:
//   1. The envelope must parse with the strict `RawTests`; otherwise the whole output is
//      INVALID_OUTPUT and the full fallback set is used.
//   2. Each item: any own key outside the item schema discards the item (`unknown_property`,
//      for example an AI `expectedOutcome`); then the strict item schema; then `payloadJson`
//      must parse to a plain JSON object within 4096 bytes, depth 5, strings 2048 (keys
//      included) and arrays 20. Duplicates (canonical JSON) are discarded.
//   3. `expectedOutcome` always comes from Outcome_Rules. The model supplies only payload
//      and descriptive text; `aiNote` is kept for display and never read by the Classifier.
//   4. At most 10 items. When fewer than 8 remain, or a category is missing and fewer than
//      10 remain, Fallback_Generator items for the missing categories are added in category
//      order. If they do not fit under 10, later AI items of categories that appear more than
//      once are dropped first, so a set that uses the fallback covers all nine categories.
//   5. Zero accepted items means INVALID_OUTPUT and the full fallback set.
// Discards carry the raw item index and a reason only; no payload text.
import {
  DEFAULT_LIMITS,
  TestCategory,
  jsonByteLength,
  type FallbackReason,
  type GenerationSource,
  type JsonObject,
  type TestCase,
} from '@sanitarium/contracts';

import { canonicalJson } from './canonical-json';
import {
  fallbackTestCase,
  fallbackTests,
  testCaseId,
  type GenerationSeed,
} from './fallback-generator';
import { expectedFor } from './outcome-rules';
import { RAW_TEST_ITEM_KEYS, RawTestItem, RawTests } from './raw-tests.schema';

export type DiscardReason =
  | 'unknown_property'
  | 'invalid_item'
  | 'payload_not_json'
  | 'payload_not_object'
  | 'payload_invalid_number'
  | 'payload_too_large'
  | 'payload_too_deep'
  | 'payload_string_too_long'
  | 'payload_array_too_long'
  | 'duplicate'
  | 'over_cap'
  | 'dropped_for_coverage';

export interface Discard {
  /** Index of the item in the model's `testCases` array. */
  readonly ordinal: number;
  readonly reason: DiscardReason;
}

export interface GenerationResult {
  readonly testCases: TestCase[];
  readonly source: GenerationSource;
  /** Set when the whole set is the fallback; null for AI_GENERATED and MIXED. */
  readonly fallbackReason: FallbackReason | null;
  readonly discards: Discard[];
}

const MAX_CASES = DEFAULT_LIMITS.testCasesMax;
const MIN_CASES = DEFAULT_LIMITS.testCasesMin;
const ALLOWED_KEYS: ReadonlySet<string> = new Set(RAW_TEST_ITEM_KEYS);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** First limit the parsed payload breaks, or null. Walks own keys only. */
function payloadLimitViolation(value: unknown, depth: number): DiscardReason | null {
  if (typeof value === 'number') return Number.isFinite(value) ? null : 'payload_invalid_number';
  if (typeof value === 'string') {
    return value.length > DEFAULT_LIMITS.testCasePayloadMaxStringLength
      ? 'payload_string_too_long'
      : null;
  }
  if (value === null || typeof value !== 'object') return null;
  if (depth + 1 > DEFAULT_LIMITS.testCasePayloadMaxDepth) return 'payload_too_deep';
  if (Array.isArray(value)) {
    if (value.length > DEFAULT_LIMITS.testCasePayloadMaxArrayLength)
      return 'payload_array_too_long';
    for (const item of value) {
      const violation = payloadLimitViolation(item, depth + 1);
      if (violation) return violation;
    }
    return null;
  }
  for (const key of Object.keys(value)) {
    if (key.length > DEFAULT_LIMITS.testCasePayloadMaxStringLength)
      return 'payload_string_too_long';
    const violation = payloadLimitViolation((value as Record<string, unknown>)[key], depth + 1);
    if (violation) return violation;
  }
  return null;
}

type Checked =
  { ok: true; item: RawTestItem; payload: JsonObject } | { ok: false; reason: DiscardReason };

function checkItem(raw: unknown): Checked {
  if (isPlainObject(raw) && Object.keys(raw).some((key) => !ALLOWED_KEYS.has(key))) {
    return { ok: false, reason: 'unknown_property' };
  }
  if (
    isPlainObject(raw) &&
    typeof raw.payloadJson === 'string' &&
    raw.payloadJson.length > DEFAULT_LIMITS.testCasePayloadMaxBytes
  ) {
    return { ok: false, reason: 'payload_too_large' }; // also over the item schema's 4096 chars
  }
  const parsed = RawTestItem.safeParse(raw);
  if (!parsed.success) return { ok: false, reason: 'invalid_item' };
  let payload: unknown;
  try {
    payload = JSON.parse(parsed.data.payloadJson) as unknown;
  } catch {
    return { ok: false, reason: 'payload_not_json' };
  }
  if (!isPlainObject(payload)) return { ok: false, reason: 'payload_not_object' };
  const violation = payloadLimitViolation(payload, 0);
  if (violation) return { ok: false, reason: violation };
  if (jsonByteLength(payload as JsonObject) > DEFAULT_LIMITS.testCasePayloadMaxBytes) {
    return { ok: false, reason: 'payload_too_large' };
  }
  return { ok: true, item: parsed.data, payload: payload as JsonObject };
}

interface Accepted {
  readonly index: number;
  readonly item: RawTestItem;
  readonly payload: JsonObject;
}

function fullFallback(
  seed: GenerationSeed,
  examinationId: string,
  reason: FallbackReason,
  discards: Discard[],
): GenerationResult {
  return {
    testCases: fallbackTests(seed, examinationId),
    source: 'DETERMINISTIC_FALLBACK',
    fallbackReason: reason,
    discards,
  };
}

export function acceptAiTests(
  raw: unknown,
  seed: GenerationSeed,
  examinationId: string,
): GenerationResult {
  const envelope = RawTests.safeParse(raw);
  if (!envelope.success) return fullFallback(seed, examinationId, 'INVALID_OUTPUT', []);

  const discards: Discard[] = [];
  const seen = new Set<string>();
  let accepted: Accepted[] = [];
  envelope.data.testCases.forEach((rawItem, index) => {
    const checked = checkItem(rawItem);
    if (!checked.ok) {
      discards.push({ ordinal: index, reason: checked.reason });
      return;
    }
    const key = canonicalJson(checked.payload);
    if (seen.has(key)) {
      discards.push({ ordinal: index, reason: 'duplicate' });
      return;
    }
    if (accepted.length >= MAX_CASES) {
      discards.push({ ordinal: index, reason: 'over_cap' });
      return;
    }
    seen.add(key);
    accepted.push({ index, item: checked.item, payload: checked.payload });
  });

  if (accepted.length === 0) return fullFallback(seed, examinationId, 'INVALID_OUTPUT', discards);

  const covered = () => new Set(accepted.map((a) => a.item.category));
  let missing = TestCategory.options.filter((c) => !covered().has(c));
  const topUp = accepted.length < MIN_CASES || (missing.length > 0 && accepted.length < MAX_CASES);

  if (topUp) {
    // Make room for every missing category by dropping later AI duplicates of a category.
    while (missing.length > MAX_CASES - accepted.length) {
      let dropAt = -1;
      for (let i = accepted.length - 1; i >= 0; i -= 1) {
        const category = accepted[i]!.item.category;
        if (accepted.filter((a) => a.item.category === category).length > 1) {
          dropAt = i;
          break;
        }
      }
      if (dropAt < 0) break; // unreachable: fewer than 10 items covering all present categories
      discards.push({ ordinal: accepted[dropAt]!.index, reason: 'dropped_for_coverage' });
      accepted = accepted.filter((_, i) => i !== dropAt);
      missing = TestCategory.options.filter((c) => !covered().has(c));
    }
  }

  const testCases: TestCase[] = accepted.map(({ index, item, payload }, i) => ({
    id: testCaseId(examinationId, `AI:${index}`),
    ordinal: i + 1,
    name: item.name,
    category: item.category,
    payload,
    purpose: item.purpose,
    securityConcern: item.securityConcern,
    expectedOutcome: expectedFor(item.category, seed),
    source: 'AI_GENERATED',
    ...(item.aiNote === undefined ? {} : { aiNote: item.aiNote }),
  }));

  if (topUp) {
    for (const category of missing) {
      if (testCases.length >= MAX_CASES) break;
      testCases.push(fallbackTestCase(seed, examinationId, category, testCases.length + 1));
    }
  }

  const mixed = testCases.some((t) => t.source === 'DETERMINISTIC_FALLBACK');
  return {
    testCases,
    source: mixed ? 'MIXED' : 'AI_GENERATED',
    fallbackReason: null,
    discards,
  };
}
