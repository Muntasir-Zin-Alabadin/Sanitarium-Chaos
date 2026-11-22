// Outcome mapping of the GeminiGateway SDK adapter (task 4.6; design 3.7.1). The SDK client
// is a mocked object: no network, no API key.
import { ApiError, type GenerateContentParameters } from '@google/genai';

import { SeedRegistry } from '../../src/demo-lab/seed-registry';
import {
  AUTOPSY_RESPONSE_SCHEMA,
  createGeminiGateway,
  GenAiGeminiGateway,
  NotConfiguredGeminiGateway,
  TESTS_RESPONSE_SCHEMA,
  type GenAiModelsClient,
} from '../../src/gemini/genai-gateway';
import { testGenerationInput, type PromptInput } from '../../src/gemini/prompt-builder';
import { acceptAiTests } from '../../src/generation/accept-ai-tests';
import { redactor } from '../../src/redaction/redactor';
import {
  extraKeysTestsOutput,
  FakeGeminiGateway,
  validTestsOutput,
} from '../helpers/fake-gemini-gateway';
import { createTestConfig } from '../helpers/test-config';

const MARKER = 'baseline-marker-value';
const INPUT = testGenerationInput({
  label: 'Ledger/Transfer',
  method: 'POST',
  baselinePayload: { note: MARKER, amount: 10 },
});
const AUTOPSY_INPUT: PromptInput = {
  kind: 'AUTOPSY',
  data: redactor.sanitize({ finding: 'UNEXPECTED_CRASH' }),
};
const CONFIG = {
  GEMINI_MODEL: 'gemini-2.5-flash',
  GEMINI_TIMEOUT_MS: 30,
  GEMINI_MAX_OUTPUT_TOKENS: 2048,
};

interface Harness {
  readonly gateway: GenAiGeminiGateway;
  readonly calls: GenerateContentParameters[];
  readonly logs: unknown[];
}

function harness(
  behavior: (params: GenerateContentParameters) => Promise<{ text?: string }>,
): Harness {
  const calls: GenerateContentParameters[] = [];
  const logs: unknown[] = [];
  const models: GenAiModelsClient = {
    generateContent: (params) => {
      calls.push(params);
      return behavior(params);
    },
  };
  const gateway = new GenAiGeminiGateway(models, CONFIG, {
    info: (obj: unknown) => logs.push(obj),
  } as never);
  return { gateway, calls, logs };
}

const never = () => new Promise<{ text?: string }>(() => undefined);

describe('GenAiGeminiGateway request shape', () => {
  it('sends one structured-output request with no retries, no continuation and no tools', async () => {
    const h = harness(() => Promise.resolve({ text: '{"testCases":[]}' }));
    await h.gateway.generateTests(INPUT);
    expect(h.calls).toHaveLength(1);
    const params = h.calls[0]!;
    expect(params.model).toBe('gemini-2.5-flash');
    expect(String(params.contents)).toContain('<untrusted_data>');
    const config = params.config!;
    expect(config).toMatchObject({
      responseMimeType: 'application/json',
      responseSchema: TESTS_RESPONSE_SCHEMA,
      maxOutputTokens: 2048,
      thinkingConfig: { thinkingBudget: 0 },
      automaticContinuation: false,
      httpOptions: { retryOptions: { attempts: 1 } },
    });
    expect(typeof config.systemInstruction).toBe('string');
    expect(config.abortSignal).toBeInstanceOf(AbortSignal);
    expect(config.responseJsonSchema).toBeUndefined();
    expect(config.tools).toBeUndefined();
  });

  it('uses the Autopsy response schema for Autopsy calls', async () => {
    const h = harness(() => Promise.resolve({ text: '{}' }));
    await h.gateway.generateAutopsy(AUTOPSY_INPUT);
    expect(h.calls[0]!.config!.responseSchema).toBe(AUTOPSY_RESPONSE_SCHEMA);
  });
});

describe('GenAiGeminiGateway outcome mapping', () => {
  it('returns the parsed JSON for a JSON response', async () => {
    const value = validTestsOutput();
    const h = harness(() => Promise.resolve({ text: JSON.stringify(value) }));
    await expect(h.gateway.generateTests(INPUT)).resolves.toEqual({ ok: true, value });
  });

  it.each([
    ['not JSON', 'not json {'],
    ['empty', '  '],
    ['missing', undefined],
  ])('maps a %s response text to INVALID_OUTPUT', async (_label, text) => {
    const h = harness(() => Promise.resolve(text === undefined ? {} : { text }));
    await expect(h.gateway.generateTests(INPUT)).resolves.toEqual({
      ok: false,
      reason: 'INVALID_OUTPUT',
    });
  });

  it.each([
    ['ApiError 429', new ApiError({ message: 'quota', status: 429 }), 'RATE_LIMIT'],
    ['ApiError 500', new ApiError({ message: 'boom', status: 500 }), 'PROVIDER_ERROR'],
    ['ApiError 400', new ApiError({ message: 'bad', status: 400 }), 'PROVIDER_ERROR'],
    ['network error', new TypeError('fetch failed'), 'PROVIDER_ERROR'],
  ])('maps %s to its reason', async (_label, error, reason) => {
    const h = harness(() => Promise.reject(error));
    await expect(h.gateway.generateTests(INPUT)).resolves.toEqual({ ok: false, reason });
  });

  it('returns TIMEOUT after GEMINI_TIMEOUT_MS, aborts the signal and discards a late result', async () => {
    let resolveLate: (value: { text: string }) => void = () => undefined;
    const h = harness(() => new Promise((resolve) => (resolveLate = resolve)));
    await expect(h.gateway.generateTests(INPUT)).resolves.toEqual({
      ok: false,
      reason: 'TIMEOUT',
    });
    expect(h.calls[0]!.config!.abortSignal!.aborted).toBe(true);
    resolveLate({ text: JSON.stringify(validTestsOutput()) }); // late result has no effect
  });

  it('returns TIME_BUDGET without a call when the caller signal is already aborted', async () => {
    const h = harness(never);
    const controller = new AbortController();
    controller.abort();
    await expect(h.gateway.generateTests(INPUT, { signal: controller.signal })).resolves.toEqual({
      ok: false,
      reason: 'TIME_BUDGET',
    });
    expect(h.calls).toHaveLength(0);
  });

  it('returns TIME_BUDGET when the caller signal aborts during the call', async () => {
    const h = harness(never);
    const controller = new AbortController();
    const pending = h.gateway.generateTests(INPUT, { signal: controller.signal });
    controller.abort();
    await expect(pending).resolves.toEqual({ ok: false, reason: 'TIME_BUDGET' });
    expect(h.calls[0]!.config!.abortSignal!.aborted).toBe(true);
  });

  it('logs reason and sizes only, never prompt or response text', async () => {
    const h = harness(() => Promise.resolve({ text: JSON.stringify({ echo: MARKER }) }));
    await h.gateway.generateTests(INPUT);
    const logged = JSON.stringify(h.logs);
    expect(logged).toContain('promptBytes');
    expect(logged).not.toContain(MARKER);
    expect(logged).not.toContain('untrusted_data');
  });
});

describe('createGeminiGateway', () => {
  const logger = { info: () => undefined } as never;

  it('returns the NOT_CONFIGURED gateway when the key is absent', async () => {
    const gateway = createGeminiGateway(createTestConfig(), logger);
    expect(gateway).toBeInstanceOf(NotConfiguredGeminiGateway);
    expect(gateway.configured).toBe(false);
    await expect(gateway.generateTests(INPUT)).resolves.toEqual({
      ok: false,
      reason: 'NOT_CONFIGURED',
    });
    await expect(gateway.generateAutopsy(AUTOPSY_INPUT)).resolves.toEqual({
      ok: false,
      reason: 'NOT_CONFIGURED',
    });
  });

  it('builds the SDK adapter when a key is set (no network at construction)', () => {
    const gateway = createGeminiGateway(
      createTestConfig({ GEMINI_API_KEY: 'test-only-placeholder-key' }),
      logger,
    );
    expect(gateway).toBeInstanceOf(GenAiGeminiGateway);
    expect(gateway.configured).toBe(true);
  });
});

describe('FakeGeminiGateway', () => {
  const seed = new SeedRegistry().get('AUTH_LOGIN');
  const examinationId = '00000000-0000-4000-8000-000000000001';

  it('plays its script in order, then the default step, and records calls', async () => {
    const fake = new FakeGeminiGateway([
      { kind: 'timeout' },
      { kind: 'rate_limit' },
      { kind: 'malformed_json' },
      { kind: 'provider_error' },
    ]);
    const reasons: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const outcome = await fake.generateTests(INPUT);
      reasons.push(outcome.ok ? 'ok' : outcome.reason);
    }
    expect(reasons).toEqual(['TIMEOUT', 'RATE_LIMIT', 'INVALID_OUTPUT', 'PROVIDER_ERROR']);
    const valid = await fake.generateTests(INPUT);
    expect(valid.ok && acceptAiTests(valid.value, seed, examinationId).source).toBe('AI_GENERATED');
    expect(fake.calls).toHaveLength(5);
  });

  it('extra keys reach acceptAiTests, which discards those items', async () => {
    const fake = new FakeGeminiGateway([{ kind: 'extra_keys' }]);
    const outcome = await fake.generateTests(INPUT);
    expect(outcome).toEqual({ ok: true, value: extraKeysTestsOutput() });
    const result = acceptAiTests(outcome.ok ? outcome.value : null, seed, examinationId);
    expect(result.source).toBe('DETERMINISTIC_FALLBACK');
    expect(result.discards.every((d) => d.reason === 'unknown_property')).toBe(true);
  });

  it('returns NOT_CONFIGURED when built unconfigured', async () => {
    const fake = new FakeGeminiGateway([], { kind: 'valid' }, false);
    await expect(fake.generateAutopsy(AUTOPSY_INPUT)).resolves.toEqual({
      ok: false,
      reason: 'NOT_CONFIGURED',
    });
  });
});
