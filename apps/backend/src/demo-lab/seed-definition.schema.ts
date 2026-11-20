// Demo_Lab seed definition schema (design 3.5.3, 3.5.4; Req 5.7, 5.8, 15.9).
//
// A seed is pure data: the simulation engine (task 2.4), the Outcome_Rules, the
// Fallback_Generator and the rule-based Autopsy read it, and nothing else defines Demo_Lab
// behavior. All values are synthetic (Req 5.2, 5.8). Every object is strict.
import {
  ExpectedBaseline,
  ExpectedOutcome,
  HttpMethod,
  JsonObjectSchema,
  SeedKey,
  SourceContext,
  TestCategory,
} from '@sanitarium/contracts';
import { z } from 'zod';

const FieldName = z.string().min(1).max(64);
const Message = z.string().min(1).max(200);

/** A regular expression source string. It must compile (checked at parse time). */
const RegexSource = z
  .string()
  .min(1)
  .max(200)
  .refine(
    (source) => {
      try {
        new RegExp(source);
        return true;
      } catch {
        return false;
      }
    },
    { error: 'invalid regular expression' },
  );

// Simulation rules, evaluated in order by `simulate` (design 3.5.3). The first rule that
// rejects decides the response. Rejection rules produce
// `{ error: 'VALIDATION_FAILED', details: [{ field, message }] }` with status 400, unless
// the rule states otherwise. "Present" means an own property whose value is not undefined.

/** The body must be a JSON object (not an array or a primitive). 400. */
const BodyObjectRule = z.object({ kind: z.literal('bodyObject'), message: Message }).strict();

/** UTF-8 size of the serialized payload above `maxBytes` gives 413 `PAYLOAD_TOO_LARGE`. */
const MaxBodyBytesRule = z
  .object({ kind: z.literal('maxBodyBytes'), maxBytes: z.number().int().positive() })
  .strict();

/** The field must be present (absent or undefined fails; null passes). 400. */
const RequiredRule = z
  .object({ kind: z.literal('required'), field: FieldName, message: Message })
  .strict();

/**
 * The field must have the JSON type. null fails. `integer` means a safe integer number.
 * With `optional: true` the rule is skipped when the field is not present. 400.
 */
const TypeRule = z
  .object({
    kind: z.literal('type'),
    field: FieldName,
    type: z.enum(['string', 'number', 'integer', 'boolean']),
    optional: z.boolean(),
    message: Message,
  })
  .strict();

/** Inclusive numeric bounds; skipped when the field is not a present number. 400. */
const RangeRule = z
  .object({
    kind: z.literal('range'),
    field: FieldName,
    min: z.number().optional(),
    max: z.number().optional(),
    message: Message,
  })
  .strict()
  .refine((rule) => rule.min !== undefined || rule.max !== undefined, {
    error: 'range needs min or max',
  });

/** Maximum string length; skipped when the field is not a present string. 400. */
const MaxLengthRule = z
  .object({
    kind: z.literal('maxLength'),
    field: FieldName,
    max: z.number().int().positive(),
    message: Message,
  })
  .strict();

/** The string must match the pattern; skipped when the field is not a present string. 400. */
const PatternRule = z
  .object({ kind: z.literal('pattern'), field: FieldName, pattern: RegexSource, message: Message })
  .strict();

/**
 * Own keys outside `knownKeys`: `reject` gives 400 for the first unknown key, `accept`
 * lets them through (a deliberate gap in some seeds).
 */
const UnknownKeysRule = z
  .object({
    kind: z.literal('unknownKeys'),
    mode: z.enum(['reject', 'accept']),
    knownKeys: z.array(FieldName).min(1),
    message: Message,
  })
  .strict();

/**
 * Simulated information leak (deliberate gap): when the string field matches `pattern`, the
 * response is 400 with `detail` built from `detailTemplate`, where `{value}` is replaced by
 * the field value. No SQL runs.
 */
const LeakOnPatternRule = z
  .object({
    kind: z.literal('leakOnPattern'),
    field: FieldName,
    pattern: RegexSource,
    detailTemplate: z.string().min(1).max(300),
  })
  .strict();

/** Synthetic credentials check: anything other than the pair gives 401 `INVALID_CREDENTIALS`. */
const CredentialsRule = z
  .object({
    kind: z.literal('credentials'),
    usernameField: FieldName,
    passwordField: FieldName,
    username: z.string().min(1).max(64),
    password: z.string().min(1).max(64),
    message: Message,
  })
  .strict();

/** The single rule that reads Treatment_State; it evaluates `seed.primaryVulnerability`. */
const PrimaryVulnerabilityRule = z.object({ kind: z.literal('primaryVulnerability') }).strict();

/** Successful response templates. */
const SuccessTemplate = z.discriminatedUnion('type', [
  /** A fixed body. */
  z.object({ type: z.literal('fixed'), body: JsonObjectSchema }).strict(),
  /**
   * `{ status: statusText, [idField]: idPrefix + first 8 hex chars of SHA-256 of the
   * serialized payload, ...echoFields copied from the payload }`.
   */
  z
    .object({
      type: z.literal('receipt'),
      statusText: z.string().min(1).max(40),
      idField: FieldName,
      idPrefix: z.string().min(1).max(20),
      echoFields: z.array(FieldName),
    })
    .strict(),
  /**
   * `{ status: statusText, [envelopeKey]: defaults with every own payload key copied over
   * them }` (the stored profile merged with the update, echoed back).
   */
  z
    .object({
      type: z.literal('mergeEcho'),
      statusText: z.string().min(1).max(40),
      envelopeKey: FieldName,
      defaults: JsonObjectSchema,
    })
    .strict(),
]);

const SuccessRule = z
  .object({
    kind: z.literal('success'),
    status: z.number().int().min(200).max(299),
    template: SuccessTemplate,
  })
  .strict();

export const SimRule = z.union([
  BodyObjectRule,
  MaxBodyBytesRule,
  RequiredRule,
  TypeRule,
  RangeRule,
  MaxLengthRule,
  PatternRule,
  UnknownKeysRule,
  LeakOnPatternRule,
  CredentialsRule,
  PrimaryVulnerabilityRule,
  SuccessRule,
]);
export type SimRule = z.infer<typeof SimRule>;

/** Trigger predicate of the Primary_Vulnerability, evaluated with own-property checks. */
export const VulnerabilityTrigger = z.discriminatedUnion('kind', [
  /** The field is an own property whose value is exactly null. */
  z.object({ kind: z.literal('fieldIsNull'), field: FieldName }).strict(),
  /** The field is a number below zero. */
  z.object({ kind: z.literal('negativeNumber'), field: FieldName }).strict(),
  /** The payload has at least one of the keys as an own property. */
  z.object({ kind: z.literal('hasAnyOwnKey'), keys: z.array(FieldName).min(1) }).strict(),
]);
export type VulnerabilityTrigger = z.infer<typeof VulnerabilityTrigger>;

export const PrimaryVulnerability = z
  .object({
    id: z.string().min(1).max(64),
    title: z.string().min(1).max(120),
    category: TestCategory,
    triggerDescription: z.string().min(1).max(300),
    trigger: VulnerabilityTrigger,
    triggerPayload: JsonObjectSchema, // exact payload, also the fallback test of `category`
    /**
     * Untreated inputs inside the trigger set that do not crash: when every trigger key
     * present is `field` and its value is in `allowedValues`, the rule is skipped and later
     * rules run (Profile: `role` in viewer, editor, admin is merged and echoed, the S1 path).
     */
    untreatedPassThrough: z
      .object({ field: FieldName, allowedValues: z.array(z.string().min(1)).min(1) })
      .strict()
      .optional(),
    untreated: z
      .object({
        status: z.literal(500),
        body: JsonObjectSchema,
        /** Fixed synthetic text. `{value}` is replaced by the numeric trigger field value. */
        stackTraceTemplate: z.string().min(1).max(2000),
      })
      .strict(),
    treated: z
      .object({
        status: z.literal(400),
        body: JsonObjectSchema,
        field: FieldName,
      })
      .strict(),
  })
  .strict();
export type PrimaryVulnerability = z.infer<typeof PrimaryVulnerability>;

export const SeedDefinition = z
  .object({
    seedKey: SeedKey,
    seedVersion: z.number().int().positive(),
    label: z.string().min(1).max(80),
    method: HttpMethod,
    route: z.string().min(1).max(120), // display only in P0
    framework: z.literal('NestJS'),
    baselinePayload: JsonObjectSchema,
    /** Req 5.8: each synthetic credential or personal-data value of the baseline is flagged. */
    syntheticFields: z.array(FieldName).min(1),
    expectedBaseline: ExpectedBaseline,
    /** Keys whose echo in a 2xx MASS_ASSIGNMENT response is evidence for Classifier rule S1. */
    privilegedKeys: z.array(FieldName),
    primaryVulnerability: PrimaryVulnerability,
    treatment: z
      .object({
        id: z.string().min(1).max(64),
        title: z.string().min(1).max(120),
        simulatedPatchSummary: z.string().min(1).max(300),
      })
      .strict(),
    sourceContext: SourceContext,
    rules: z.array(SimRule).min(2), // ordered, includes the single primaryVulnerability rule
    contract: z.record(TestCategory, ExpectedOutcome), // Outcome_Rules, all nine categories
    fallbackPayloads: z.record(TestCategory, JsonObjectSchema), // Fallback_Generator, all nine
    autopsyTemplate: z
      .object({
        rootCause: z.string().min(1).max(600),
        remediation: z.string().min(1).max(800),
        evidenceHint: z.string().min(1).max(300),
      })
      .strict(),
  })
  .strict()
  .superRefine((seed, ctx) => {
    const primaryRules = seed.rules.filter((rule) => rule.kind === 'primaryVulnerability').length;
    if (primaryRules !== 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['rules'],
        message: `expected exactly one primaryVulnerability rule, found ${primaryRules}`,
      });
    }
    const last = seed.rules[seed.rules.length - 1];
    if (last?.kind !== 'success' || seed.rules.filter((r) => r.kind === 'success').length !== 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['rules'],
        message: 'the last rule, and only the last, must be success',
      });
    }
    for (const field of seed.syntheticFields) {
      if (!Object.hasOwn(seed.baselinePayload, field)) {
        ctx.addIssue({
          code: 'custom',
          path: ['syntheticFields'],
          message: `synthetic field ${field} is not in the baseline payload`,
        });
      }
    }
  });
export type SeedDefinition = z.infer<typeof SeedDefinition>;
export type SeedDefinitionInput = z.input<typeof SeedDefinition>;
