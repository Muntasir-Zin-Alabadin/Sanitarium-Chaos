// Scriptable fake GeminiGateway (task 4.6; testing steering: never live Gemini in tests).
// Inject it through Nest DI: `createTestingModule({ geminiGateway: new FakeGeminiGateway() })`
// or `createTestApp({ geminiGateway: ... })`.
//
// Each call takes the next scripted step (or `defaultStep` when the script is empty) and
// returns the outcome the SDK adapter would return for that provider behavior:
//   timeout         TIMEOUT
//   rate_limit      RATE_LIMIT (provider 429)
//   provider_error  PROVIDER_ERROR (non-429 status)
//   malformed_json  INVALID_OUTPUT (response text is not JSON)
//   extra_keys      ok, a test envelope whose items carry an `expectedOutcome` key
//   valid           ok, a valid nine-category test envelope (or the given value)
//   not_configured  NOT_CONFIGURED
// Every call is recorded (kind, prompt input, whether a signal was passed); no payload is
// ever sent anywhere.
import { TestCategory, type JsonObject } from '@sanitarium/contracts';

import {
  geminiFailure,
  type GeminiCallContext,
  type GeminiGateway,
  type GeminiOutcome,
} from '../../src/gemini/gemini-gateway.port';
import type { PromptInput } from '../../src/gemini/prompt-builder';

export type FakeGeminiStep =
  | { readonly kind: 'timeout' }
  | { readonly kind: 'rate_limit' }
  | { readonly kind: 'provider_error' }
  | { readonly kind: 'malformed_json' }
  | { readonly kind: 'extra_keys'; readonly value?: unknown }
  | { readonly kind: 'valid'; readonly value?: unknown }
  | { readonly kind: 'not_configured' };

export interface FakeGeminiCall {
  readonly method: 'generateTests' | 'generateAutopsy';
  readonly input: PromptInput;
  readonly hadSignal: boolean;
}

/** A valid model test envelope: one item per category, distinct payloads. */
export function validTestsOutput(): { testCases: JsonObject[] } {
  return {
    testCases: TestCategory.options.map((category, i) => ({
      category,
      name: `AI ${category}`,
      purpose: `Probe ${category}`,
      securityConcern: 'Input validation',
      payloadJson: JSON.stringify({ probe: i }),
    })),
  };
}

/** The valid envelope with an extra `expectedOutcome` key on every item. */
export function extraKeysTestsOutput(): { testCases: JsonObject[] } {
  return {
    testCases: validTestsOutput().testCases.map((item) => ({
      ...item,
      expectedOutcome: { kind: 'SUCCESS_2XX' },
    })),
  };
}

/** A valid Autopsy interpretation object (design 3.7.7 fields without source). */
export function validAutopsyOutput(): JsonObject {
  return {
    probableRootCause: 'Missing input check',
    evidence: ['Recorded status 500'],
    interpretation: 'The handler reads a field before validating it.',
    severity: 'HIGH',
    confidence: 'MEDIUM',
    remediation: 'Validate the field before use.',
    forensicCommentary: 'The chart notes a sudden flatline.',
  };
}

export class FakeGeminiGateway implements GeminiGateway {
  readonly calls: FakeGeminiCall[] = [];
  private readonly script: FakeGeminiStep[];

  constructor(
    script: readonly FakeGeminiStep[] = [],
    private readonly defaultStep: FakeGeminiStep = { kind: 'valid' },
    readonly configured: boolean = true,
  ) {
    this.script = [...script];
  }

  /** Appends steps to the script. */
  enqueue(...steps: FakeGeminiStep[]): this {
    this.script.push(...steps);
    return this;
  }

  generateTests(input: PromptInput, ctx?: GeminiCallContext): Promise<GeminiOutcome<unknown>> {
    return Promise.resolve(this.run('generateTests', input, ctx));
  }

  generateAutopsy(input: PromptInput, ctx?: GeminiCallContext): Promise<GeminiOutcome<unknown>> {
    return Promise.resolve(this.run('generateAutopsy', input, ctx));
  }

  private run(
    method: FakeGeminiCall['method'],
    input: PromptInput,
    ctx: GeminiCallContext | undefined,
  ): GeminiOutcome<unknown> {
    this.calls.push({ method, input, hadSignal: ctx?.signal !== undefined });
    if (!this.configured) return geminiFailure('NOT_CONFIGURED');
    if (ctx?.signal?.aborted) return geminiFailure('TIME_BUDGET');
    const step = this.script.shift() ?? this.defaultStep;
    const tests = method === 'generateTests';
    switch (step.kind) {
      case 'timeout':
        return geminiFailure('TIMEOUT');
      case 'rate_limit':
        return geminiFailure('RATE_LIMIT');
      case 'provider_error':
        return geminiFailure('PROVIDER_ERROR');
      case 'malformed_json':
        return geminiFailure('INVALID_OUTPUT');
      case 'not_configured':
        return geminiFailure('NOT_CONFIGURED');
      case 'extra_keys':
        return {
          ok: true,
          value:
            step.value ?? (tests ? extraKeysTestsOutput() : { ...validAutopsyOutput(), extra: 1 }),
        };
      case 'valid':
        return {
          ok: true,
          value: step.value ?? (tests ? validTestsOutput() : validAutopsyOutput()),
        };
    }
  }
}
