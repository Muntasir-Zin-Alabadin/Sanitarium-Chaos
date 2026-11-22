// GeminiGateway port (task 4.6; design 3.7.1; Req 9.1, 9.3, 9.4, 9.5, 9.8, 9.9).
//
// Callers (TestGenerator in 4.7, AutopsyService in 4.9) depend on this port only. The SDK
// adapter in `genai-gateway.ts` is the only module that imports `@google/genai`; tests
// replace the GEMINI_GATEWAY provider with the scriptable fake in
// `test/helpers/fake-gemini-gateway.ts`.
//
// - Every failure is a result value, never a throw and never an HTTP error. The caller
//   answers a failure with the deterministic fallback and the reason category.
// - A success carries the parsed JSON only. It is untrusted model output: the envelope and
//   every item are validated afterwards (`acceptAiTests` for tests, the strict
//   AutopsyReport schema for Autopsy). The model never supplies expected outcomes.
// - `TIME_BUDGET` is decided by the caller from its own deadline (design 3.7.4). The
//   gateway also returns it when the caller's signal is already aborted or aborts during
//   the call.
import type { FallbackReason } from '@sanitarium/contracts';

import type { PromptInput } from './prompt-builder';

/** DI token of the GeminiGateway port. */
export const GEMINI_GATEWAY = Symbol.for('sanitarium.GeminiGateway');

/** TIMEOUT, INVALID_OUTPUT, RATE_LIMIT, NOT_CONFIGURED, TIME_BUDGET or PROVIDER_ERROR. */
export type GeminiFailureReason = FallbackReason;

export type GeminiOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: GeminiFailureReason };

export interface GeminiCallContext {
  /** Aborted by the caller's deadline (Examination cap or AUTOPSY_MAX_MS). */
  readonly signal?: AbortSignal;
}

export interface GeminiGateway {
  /** True when a key is configured. False means every call returns NOT_CONFIGURED. */
  readonly configured: boolean;
  /** Test generation. `value` is the parsed JSON envelope (unvalidated). */
  generateTests(input: PromptInput, ctx?: GeminiCallContext): Promise<GeminiOutcome<unknown>>;
  /** Autopsy interpretation. `value` is the parsed JSON object (unvalidated). */
  generateAutopsy(input: PromptInput, ctx?: GeminiCallContext): Promise<GeminiOutcome<unknown>>;
}

export const geminiFailure = (reason: GeminiFailureReason): GeminiOutcome<never> =>
  Object.freeze({ ok: false, reason });
