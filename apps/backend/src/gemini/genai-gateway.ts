// GeminiGateway SDK adapter (task 4.6; design 3.7.1; Req 9.1, 9.3, 9.4, 9.5, 9.8, 9.9).
// The ONLY module that imports `@google/genai`.
//
// Call shape, checked against the installed `@google/genai` 3.6.1 type declarations
// (dist/node/node.d.ts), not yet against a live call (gate V-4):
//   ai.models.generateContent({ model, contents, config: { systemInstruction,
//     responseMimeType: 'application/json', responseSchema, temperature, maxOutputTokens,
//     thinkingConfig: { thinkingBudget: 0 }, abortSignal, automaticContinuation: false,
//     httpOptions: { retryOptions: { attempts: 1 } } } })
// - `responseSchema` (typed `Schema` with the `Type` enum) and `responseJsonSchema` (plain
//   JSON Schema) both exist; only one may be set. This adapter uses `responseSchema`.
// - `abortSignal` is documented as client-only: aborting does not cancel the request at the
//   service and usage is still charged. So the timeout is a `Promise.race` with a timer
//   that also aborts the signal; a late result is discarded.
// - Retries: `HttpRetryOptions.attempts` "If 0 or 1, it means no retries"; 1 is set.
//   `automaticContinuation` defaults to true (re-sends on finish reason CONTINUATION) and is
//   turned off, so one call is at most one request (GEMINI_RETRIES = 0).
// - Errors: `ApiError` carries the HTTP `status`. 429 is RATE_LIMIT, any other error is
//   PROVIDER_ERROR (amendment A-6).
// - No tools or function declarations are configured (design 3.7.2).
//
// Logging: reason, duration and sizes only. Never the key, prompt or response text.
import {
  ApiError,
  GoogleGenAI,
  Type,
  type GenerateContentParameters,
  type Schema,
} from '@google/genai';
import { TestCategory } from '@sanitarium/contracts';
import type { Logger } from 'pino';

import type { AppConfig } from '../config/app-config';
import {
  geminiFailure,
  type GeminiCallContext,
  type GeminiFailureReason,
  type GeminiGateway,
  type GeminiOutcome,
} from './gemini-gateway.port';
import { buildPrompt, type PromptInput } from './prompt-builder';

/** The part of the SDK client the adapter uses (`GoogleGenAI['models']`). */
export interface GenAiModelsClient {
  generateContent(
    params: GenerateContentParameters,
  ): Promise<{ readonly text?: string | undefined }>;
}

export const GEMINI_TEMPERATURE = 0.4;

const str = (maxLength: number): Schema => ({ type: Type.STRING, maxLength: String(maxLength) });

/** Response schema for test generation; `payloadJson` is a JSON object encoded as a string. */
export const TESTS_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    testCases: {
      type: Type.ARRAY,
      maxItems: '20',
      items: {
        type: Type.OBJECT,
        properties: {
          category: { type: Type.STRING, format: 'enum', enum: [...TestCategory.options] },
          name: str(80),
          purpose: str(240),
          securityConcern: str(240),
          payloadJson: str(4096),
          aiNote: str(300),
        },
        required: ['category', 'name', 'purpose', 'securityConcern', 'payloadJson'],
        propertyOrdering: [
          'category',
          'name',
          'purpose',
          'securityConcern',
          'payloadJson',
          'aiNote',
        ],
      },
    },
  },
  required: ['testCases'],
};

/** Response schema for the Autopsy interpretation (design 3.7.7; source set by the server). */
export const AUTOPSY_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    probableRootCause: str(600),
    evidence: { type: Type.ARRAY, maxItems: '6', items: str(300) },
    interpretation: str(800),
    severity: { type: Type.STRING, format: 'enum', enum: ['INFO', 'LOW', 'MEDIUM', 'HIGH'] },
    confidence: { type: Type.STRING, format: 'enum', enum: ['LOW', 'MEDIUM', 'HIGH'] },
    remediation: str(800),
    codeExample: {
      type: Type.OBJECT,
      properties: { before: str(2000), after: str(2000), isExactPatch: { type: Type.BOOLEAN } },
      required: ['before', 'after', 'isExactPatch'],
    },
    forensicCommentary: str(400),
  },
  required: [
    'probableRootCause',
    'evidence',
    'interpretation',
    'severity',
    'confidence',
    'remediation',
    'forensicCommentary',
  ],
};

const RESPONSE_SCHEMAS: Readonly<Record<PromptInput['kind'], Schema>> = {
  GENERATE_TESTS: TESTS_RESPONSE_SCHEMA,
  AUTOPSY: AUTOPSY_RESPONSE_SCHEMA,
};

/** HTTP status of an SDK error, if it has one. */
function statusOf(error: unknown): number | undefined {
  if (error instanceof ApiError) return error.status;
  if (typeof error === 'object' && error !== null && Object.hasOwn(error, 'status')) {
    const status = (error as { status: unknown }).status;
    return typeof status === 'number' ? status : undefined;
  }
  return undefined;
}

/** Maps a thrown SDK error to a reason category. */
export function reasonForError(error: unknown): GeminiFailureReason {
  return statusOf(error) === 429 ? 'RATE_LIMIT' : 'PROVIDER_ERROR';
}

/** Parses the response text; anything but JSON text is INVALID_OUTPUT. */
export function parseResponseText(text: string | undefined): GeminiOutcome<unknown> {
  if (typeof text !== 'string' || text.trim() === '') return geminiFailure('INVALID_OUTPUT');
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return geminiFailure('INVALID_OUTPUT');
  }
}

type Settled =
  | { readonly kind: 'response'; readonly text: string | undefined }
  | { readonly kind: 'error'; readonly error: unknown }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'aborted' };

export class GenAiGeminiGateway implements GeminiGateway {
  readonly configured = true;

  constructor(
    private readonly models: GenAiModelsClient,
    private readonly config: Pick<
      AppConfig,
      'GEMINI_MODEL' | 'GEMINI_TIMEOUT_MS' | 'GEMINI_MAX_OUTPUT_TOKENS'
    >,
    private readonly logger: Pick<Logger, 'info'>,
  ) {}

  generateTests(input: PromptInput, ctx?: GeminiCallContext): Promise<GeminiOutcome<unknown>> {
    return this.call(input, ctx);
  }

  generateAutopsy(input: PromptInput, ctx?: GeminiCallContext): Promise<GeminiOutcome<unknown>> {
    return this.call(input, ctx);
  }

  private async call(input: PromptInput, ctx?: GeminiCallContext): Promise<GeminiOutcome<unknown>> {
    const outer = ctx?.signal;
    if (outer?.aborted) return this.done(input.kind, geminiFailure('TIME_BUDGET'), 0, 0);

    const prompt = buildPrompt(input);
    const controller = new AbortController();
    const started = Date.now();
    let timer: NodeJS.Timeout | undefined;
    let onOuterAbort: (() => void) | undefined;

    const request = this.models
      .generateContent({
        model: this.config.GEMINI_MODEL,
        contents: prompt.userContent,
        config: {
          systemInstruction: prompt.systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMAS[input.kind],
          temperature: GEMINI_TEMPERATURE,
          maxOutputTokens: this.config.GEMINI_MAX_OUTPUT_TOKENS,
          thinkingConfig: { thinkingBudget: 0 },
          abortSignal: controller.signal,
          automaticContinuation: false,
          httpOptions: { retryOptions: { attempts: 1 } },
        },
      })
      .then(
        (response): Settled => ({ kind: 'response', text: response.text }),
        (error: unknown): Settled => ({ kind: 'error', error }),
      );
    const timeout = new Promise<Settled>((resolve) => {
      timer = setTimeout(() => resolve({ kind: 'timeout' }), this.config.GEMINI_TIMEOUT_MS);
      timer.unref();
    });
    const aborted = new Promise<Settled>((resolve) => {
      if (outer === undefined) return;
      onOuterAbort = () => resolve({ kind: 'aborted' });
      outer.addEventListener('abort', onOuterAbort, { once: true });
    });

    let settled: Settled;
    try {
      settled = await Promise.race([request, timeout, aborted]);
    } finally {
      clearTimeout(timer);
      if (onOuterAbort !== undefined) outer?.removeEventListener('abort', onOuterAbort);
    }
    if (settled.kind === 'timeout' || settled.kind === 'aborted') {
      controller.abort(); // client-side only; the late result is discarded
    }

    const elapsed = Date.now() - started;
    switch (settled.kind) {
      case 'timeout':
        return this.done(input.kind, geminiFailure('TIMEOUT'), elapsed, prompt.bytes);
      case 'aborted':
        return this.done(input.kind, geminiFailure('TIME_BUDGET'), elapsed, prompt.bytes);
      case 'error':
        return this.done(
          input.kind,
          geminiFailure(reasonForError(settled.error)),
          elapsed,
          prompt.bytes,
          statusOf(settled.error),
        );
      case 'response':
        return this.done(
          input.kind,
          parseResponseText(settled.text),
          elapsed,
          prompt.bytes,
          undefined,
          settled.text?.length,
        );
    }
  }

  private done(
    kind: PromptInput['kind'],
    outcome: GeminiOutcome<unknown>,
    durationMs: number,
    promptBytes: number,
    providerStatus?: number,
    responseChars?: number,
  ): GeminiOutcome<unknown> {
    this.logger.info(
      {
        gemini: {
          kind,
          ok: outcome.ok,
          reason: outcome.ok ? null : outcome.reason,
          durationMs,
          promptBytes,
          ...(providerStatus === undefined ? {} : { providerStatus }),
          ...(responseChars === undefined ? {} : { responseChars }),
        },
      },
      'gemini.call',
    );
    return outcome;
  }
}

/** Used when GEMINI_API_KEY is absent: no SDK client, every call is NOT_CONFIGURED. */
export class NotConfiguredGeminiGateway implements GeminiGateway {
  readonly configured = false;

  generateTests(): Promise<GeminiOutcome<unknown>> {
    return Promise.resolve(geminiFailure('NOT_CONFIGURED'));
  }

  generateAutopsy(): Promise<GeminiOutcome<unknown>> {
    return Promise.resolve(geminiFailure('NOT_CONFIGURED'));
  }
}

/** Builds the gateway from the validated config. An absent key never fails startup. */
export function createGeminiGateway(
  config: AppConfig,
  logger: Pick<Logger, 'info'>,
): GeminiGateway {
  const apiKey = config.GEMINI_API_KEY;
  if (apiKey === undefined || apiKey === '') return new NotConfiguredGeminiGateway();
  const client = new GoogleGenAI({
    apiKey,
    httpOptions: { retryOptions: { attempts: 1 } },
  });
  return new GenAiGeminiGateway(client.models, config, logger);
}
