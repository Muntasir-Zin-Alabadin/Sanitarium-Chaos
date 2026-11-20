// Demo_Lab simulation engine (design 3.5.3, 3.5.6; Req 5.4, 5.9, 12.4, 12.9).
//
// `simulate(seed, payload, treatmentState)` is pure and total: for any input it returns a
// simulated response and never throws. It evaluates the seed's ordered rules; the first
// rule that decides gives the response. A simulated Flatline is data (`flatline: true`),
// never a thrown error.
//
// Untrusted input rules (security steering): the payload is read only through own-property
// checks (`Object.hasOwn`); it is never assigned, spread or `Object.assign`ed onto shared
// objects. Response bodies are built with `Object.fromEntries`, which defines own data
// properties, so a `__proto__` key in the payload stays an ordinary key and changes no
// prototype. Seed bodies are copied, never returned by reference.
//
// Only the `primaryVulnerability` rule reads `treatmentState` (Req 5.9, Property 13).
import { createHash } from 'node:crypto';
import {
  type JsonObject,
  type JsonValue,
  type TreatmentKind,
  utf8ByteLength,
} from '@sanitarium/contracts';

import type { Seed } from './seed-registry';

/** Simulated response of one Demo_Lab execution. */
export interface SimOutcome {
  readonly status: number;
  readonly body: JsonObject;
  /** True for a simulated unhandled server error (Flatline). */
  readonly flatline: boolean;
  /** Fixed synthetic stack text for a Flatline, otherwise null. */
  readonly stackTrace: string | null;
  /** Primary_Vulnerability id when the primary rule saw its trigger, otherwise null. */
  readonly matchedVulnerabilityId: string | null;
}

type SeedRule = Seed['rules'][number];
type Payload = Readonly<Record<string, unknown>>;

/** Field name used in validation details when the whole body is rejected. */
export const BODY_FIELD = 'body';

function isPlainObject(value: unknown): value is Payload {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Own property value, or undefined when the key is not an own property. */
function own(payload: Payload, key: string): unknown {
  return Object.hasOwn(payload, key) ? payload[key] : undefined;
}

/** "Present" means an own property whose value is not undefined. */
function isPresent(payload: Payload, key: string): boolean {
  return Object.hasOwn(payload, key) && payload[key] !== undefined;
}

/** UTF-8 size of the JSON text, or Infinity when the value cannot be serialized. */
function serializedBytes(value: unknown): number {
  try {
    const text = JSON.stringify(value);
    return typeof text === 'string' ? utf8ByteLength(text) : Number.POSITIVE_INFINITY;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function serialize(value: unknown): string {
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return '';
  }
}

/** Deep copy of seed JSON (seed data is frozen and shared). */
function copyJson<T extends JsonValue>(value: T): T {
  return structuredClone(value);
}

function copyJsonObject(value: Readonly<Record<string, unknown>>): JsonObject {
  return copyJson(value as JsonObject);
}

/**
 * Copy of a payload value as JSON (JSON.parse defines `__proto__` as an own key), or
 * undefined when the value has no JSON form. The payload size rule has already rejected
 * values that cannot be serialized at all.
 */
function copyPayloadValue(value: unknown): JsonValue | undefined {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? undefined : (JSON.parse(text) as JsonValue);
  } catch {
    return undefined;
  }
}

function validationFailed(field: string, message: string): SimOutcome {
  return {
    status: 400,
    body: { error: 'VALIDATION_FAILED', details: [{ field, message }] },
    flatline: false,
    stackTrace: null,
    matchedVulnerabilityId: null,
  };
}

function hasType(value: unknown, type: 'string' | 'number' | 'integer' | 'boolean'): boolean {
  switch (type) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return Number.isSafeInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
  }
}

/** True when the payload satisfies the seed's Primary_Vulnerability trigger predicate. */
export function triggerMatches(seed: Seed, payload: Payload): boolean {
  const trigger = seed.primaryVulnerability.trigger;
  switch (trigger.kind) {
    case 'fieldIsNull':
      return Object.hasOwn(payload, trigger.field) && payload[trigger.field] === null;
    case 'negativeNumber': {
      const value = own(payload, trigger.field);
      return typeof value === 'number' && value < 0;
    }
    case 'hasAnyOwnKey':
      return trigger.keys.some((key) => Object.hasOwn(payload, key));
  }
}

/** Untreated pass-through inside the trigger set (Profile: known roles are merged, S1). */
function untreatedPassesThrough(seed: Seed, payload: Payload): boolean {
  const passThrough = seed.primaryVulnerability.untreatedPassThrough;
  const trigger = seed.primaryVulnerability.trigger;
  if (passThrough === undefined || trigger.kind !== 'hasAnyOwnKey') return false;
  const presentKeys = trigger.keys.filter((key) => Object.hasOwn(payload, key));
  if (presentKeys.length === 0) return false;
  return presentKeys.every((key) => {
    if (key !== passThrough.field) return false;
    const value = payload[key];
    return typeof value === 'string' && passThrough.allowedValues.includes(value);
  });
}

/** Stack text with `{value}` replaced by the numeric trigger field value (numbers only). */
function stackTraceFor(seed: Seed, payload: Payload): string {
  const primary = seed.primaryVulnerability;
  const template = primary.untreated.stackTraceTemplate;
  if (primary.trigger.kind !== 'negativeNumber') return template;
  const value = own(payload, primary.trigger.field);
  return typeof value === 'number' ? template.replaceAll('{value}', String(value)) : template;
}

function primaryOutcome(seed: Seed, payload: Payload, state: TreatmentKind): SimOutcome | null {
  if (!triggerMatches(seed, payload)) return null;
  const primary = seed.primaryVulnerability;
  if (state === 'TREATED') {
    return {
      status: primary.treated.status,
      body: copyJsonObject(primary.treated.body),
      flatline: false,
      stackTrace: null,
      matchedVulnerabilityId: primary.id,
    };
  }
  if (untreatedPassesThrough(seed, payload)) return null;
  return {
    status: primary.untreated.status,
    body: copyJsonObject(primary.untreated.body),
    flatline: true,
    stackTrace: stackTraceFor(seed, payload),
    matchedVulnerabilityId: primary.id,
  };
}

type SuccessRule = Extract<SeedRule, { kind: 'success' }>;

function successBody(rule: SuccessRule, payload: Payload): JsonObject {
  const template = rule.template;
  switch (template.type) {
    case 'fixed':
      return copyJsonObject(template.body);
    case 'receipt': {
      const digest = createHash('sha256').update(serialize(payload), 'utf8').digest('hex');
      const entries: [string, JsonValue][] = [
        ['status', template.statusText],
        [template.idField, `${template.idPrefix}${digest.slice(0, 8)}`],
      ];
      for (const field of template.echoFields) {
        const value = copyPayloadValue(own(payload, field));
        if (value !== undefined) entries.push([field, value]);
      }
      return Object.fromEntries(entries);
    }
    case 'mergeEcho': {
      // Defaults first, then every own payload key over them (Map keeps first-seen order).
      const merged = new Map<string, JsonValue>(Object.entries(copyJsonObject(template.defaults)));
      for (const key of Object.keys(payload)) {
        const value = copyPayloadValue(payload[key]);
        if (value !== undefined) merged.set(key, value);
      }
      return Object.fromEntries([
        ['status', template.statusText],
        [template.envelopeKey, Object.fromEntries(merged)],
      ]);
    }
  }
}

/** Applies one rule. Returns the deciding outcome, or null to continue with the next rule. */
function applyRule(
  seed: Seed,
  rule: SeedRule,
  payload: Payload,
  state: TreatmentKind,
): SimOutcome | null {
  switch (rule.kind) {
    case 'bodyObject':
      return null; // checked before the payload is narrowed, see simulate()
    case 'maxBodyBytes':
      return serializedBytes(payload) > rule.maxBytes
        ? {
            status: 413,
            body: {
              error: 'PAYLOAD_TOO_LARGE',
              message: `body exceeds ${rule.maxBytes} bytes`,
            },
            flatline: false,
            stackTrace: null,
            matchedVulnerabilityId: null,
          }
        : null;
    case 'required':
      return isPresent(payload, rule.field) ? null : validationFailed(rule.field, rule.message);
    case 'type': {
      if (rule.optional && !isPresent(payload, rule.field)) return null;
      return hasType(own(payload, rule.field), rule.type)
        ? null
        : validationFailed(rule.field, rule.message);
    }
    case 'range': {
      const value = own(payload, rule.field);
      if (typeof value !== 'number') return null;
      const belowMin = rule.min !== undefined && value < rule.min;
      const aboveMax = rule.max !== undefined && value > rule.max;
      return belowMin || aboveMax ? validationFailed(rule.field, rule.message) : null;
    }
    case 'maxLength': {
      const value = own(payload, rule.field);
      return typeof value === 'string' && value.length > rule.max
        ? validationFailed(rule.field, rule.message)
        : null;
    }
    case 'pattern': {
      const value = own(payload, rule.field);
      return typeof value === 'string' && !new RegExp(rule.pattern).test(value)
        ? validationFailed(rule.field, rule.message)
        : null;
    }
    case 'unknownKeys': {
      if (rule.mode === 'accept') return null;
      const unknown = Object.keys(payload).find((key) => !rule.knownKeys.includes(key));
      return unknown === undefined ? null : validationFailed(unknown, rule.message);
    }
    case 'leakOnPattern': {
      const value = own(payload, rule.field);
      if (typeof value !== 'string' || !new RegExp(rule.pattern).test(value)) return null;
      // Simulated information leak (deliberate gap). No SQL runs.
      return {
        status: 400,
        body: { error: 'DATABASE_ERROR', detail: rule.detailTemplate.replaceAll('{value}', value) },
        flatline: false,
        stackTrace: null,
        matchedVulnerabilityId: null,
      };
    }
    case 'credentials': {
      const ok =
        own(payload, rule.usernameField) === rule.username &&
        own(payload, rule.passwordField) === rule.password;
      return ok
        ? null
        : {
            status: 401,
            body: { error: 'INVALID_CREDENTIALS', message: rule.message },
            flatline: false,
            stackTrace: null,
            matchedVulnerabilityId: null,
          };
    }
    case 'primaryVulnerability':
      return primaryOutcome(seed, payload, state);
    case 'success':
      return {
        status: rule.status,
        body: successBody(rule, payload),
        flatline: false,
        stackTrace: null,
        matchedVulnerabilityId: null,
      };
  }
}

/** Marks an outcome decided after the primary rule saw its trigger (S1 pass-through path). */
function withMatch(outcome: SimOutcome, matchedVulnerabilityId: string | null): SimOutcome {
  return matchedVulnerabilityId === null || outcome.matchedVulnerabilityId !== null
    ? outcome
    : { ...outcome, matchedVulnerabilityId };
}

/**
 * Simulates one Demo_Lab request. Pure and total: any value as payload, any seed and
 * either Treatment_State give a response; nothing is thrown and nothing is mutated.
 */
export function simulate(seed: Seed, payload: unknown, treatmentState: TreatmentKind): SimOutcome {
  let matched: string | null = null;
  for (const rule of seed.rules) {
    if (rule.kind === 'bodyObject') {
      if (!isPlainObject(payload)) return validationFailed(BODY_FIELD, rule.message);
      continue;
    }
    if (!isPlainObject(payload)) continue; // only reachable for a seed without bodyObject
    if (rule.kind === 'primaryVulnerability' && triggerMatches(seed, payload)) {
      matched = seed.primaryVulnerability.id;
    }
    const outcome = applyRule(seed, rule, payload, treatmentState);
    if (outcome !== null) return withMatch(outcome, matched);
  }
  // Unreachable for a parsed seed (the last rule is success); kept total for any input.
  return validationFailed(BODY_FIELD, 'no rule decided the request');
}
