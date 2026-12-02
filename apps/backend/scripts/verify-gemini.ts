// Gemini diagnostic. Run: pnpm --filter backend verify:gemini
//
// Reads GEMINI_API_KEY and GEMINI_MODEL (default gemini-2.5-flash) from process.env only
// and never prints either. Makes one SDK call for the tests schema and one for the autopsy
// schema (no retries), with the same request shape as the real gateway, then prints per
// call: ok/failed, HTTP status, the SDK error message (redacted, 300 chars max), the reason
// category the gateway would map it to, and whether the output passes acceptAiTests /
// RawAutopsy. Prompts are built from synthetic Demo_Lab data only.
import { ApiError, GoogleGenAI, type Schema } from '@google/genai';
import type { JsonObject } from '@sanitarium/contracts';

import { SEEDS } from '../src/demo-lab/seed-registry';
import { RawAutopsy } from '../src/findings/autopsy-generator';
import {
  AUTOPSY_RESPONSE_SCHEMA,
  GEMINI_TEMPERATURE,
  parseResponseText,
  reasonForError,
  TESTS_RESPONSE_SCHEMA,
} from '../src/gemini/genai-gateway';
import { buildPrompt, testGenerationInput, type PromptInput } from '../src/gemini/prompt-builder';
import { acceptAiTests } from '../src/generation/accept-ai-tests';
import { redactor } from '../src/redaction/redactor';

const TIMEOUT_MS = 12_000;
const MAX_OUTPUT_TOKENS = 2048;

interface CallResult {
  readonly ok: boolean;
  readonly status: number | undefined;
  readonly message: string | undefined;
  readonly reason: string;
  readonly text: string | undefined;
}

function safeMessage(error: unknown, apiKey: string): string {
  let text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  if (apiKey !== '') text = text.split(apiKey).join('[redacted]');
  text = text.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[redacted]').replace(/\s+/g, ' ');
  return redactor.sanitizeText(text).slice(0, 300);
}

async function callOnce(
  ai: GoogleGenAI,
  model: string,
  input: PromptInput,
  schema: Schema,
  apiKey: string,
): Promise<CallResult> {
  const prompt = buildPrompt(input);
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), TIMEOUT_MS);
  });
  const request = ai.models
    .generateContent({
      model,
      contents: prompt.userContent,
      config: {
        systemInstruction: prompt.systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: schema,
        temperature: GEMINI_TEMPERATURE,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        thinkingConfig: { thinkingBudget: 0 },
        abortSignal: controller.signal,
        automaticContinuation: false,
        httpOptions: { retryOptions: { attempts: 1 } },
      },
    })
    .then(
      (response) => ({ kind: 'response' as const, text: response.text }),
      (error: unknown) => ({ kind: 'error' as const, error }),
    );
  const settled = await Promise.race([request, timeout]);
  clearTimeout(timer);
  if (settled === 'timeout') {
    controller.abort();
    return {
      ok: false,
      status: undefined,
      message: 'timed out',
      reason: 'TIMEOUT',
      text: undefined,
    };
  }
  if (settled.kind === 'error') {
    const status = settled.error instanceof ApiError ? settled.error.status : undefined;
    return {
      ok: false,
      status,
      message: safeMessage(settled.error, apiKey),
      reason: reasonForError(settled.error),
      text: undefined,
    };
  }
  const parsed = parseResponseText(settled.text);
  return {
    ok: parsed.ok,
    status: 200,
    message: undefined,
    reason: parsed.ok ? 'none' : parsed.reason,
    text: settled.text,
  };
}

function report(name: string, r: CallResult): void {
  console.log(`\n[${name}] ${r.ok ? 'ok' : 'failed'}`);
  console.log(`  http status: ${r.status ?? 'n/a'}`);
  console.log(`  gateway reason: ${r.reason}`);
  if (r.message !== undefined) console.log(`  sdk error: ${r.message}`);
}

function parsedJson(text: string | undefined): unknown {
  const outcome = parseResponseText(text);
  return outcome.ok ? outcome.value : undefined;
}

async function main(): Promise<number> {
  const apiKey = process.env.GEMINI_API_KEY ?? '';
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  if (apiKey === '') {
    console.error('GEMINI_API_KEY is not set. Set it in this shell only; it is never printed.');
    return 2;
  }
  console.log(`Gemini diagnostic: model ${model}, one call per schema, no retries.`);
  const ai = new GoogleGenAI({ apiKey, httpOptions: { retryOptions: { attempts: 1 } } });

  const seed = SEEDS[0]!;
  const testsInput = testGenerationInput({
    label: seed.label,
    method: seed.method,
    baselinePayload: seed.baselinePayload,
  });
  const autopsyInput: PromptInput = {
    kind: 'AUTOPSY',
    data: redactor.sanitize<JsonObject>({
      patient: seed.label,
      method: seed.method,
      test: { name: 'Oversized field', category: 'OVERSIZED_INPUT' },
      payload: { example: 'synthetic payload' },
      observed: { status: 500, flatline: true, bodyExcerpt: 'Unhandled server error (synthetic)' },
      finding: {
        failureClass: 'UNEXPECTED_CRASH',
        deterministicObservation: 'The simulated endpoint returned a 500 for this payload.',
        isPrimary: true,
      },
    }),
  };

  let failures = 0;

  const tests = await callOnce(ai, model, testsInput, TESTS_RESPONSE_SCHEMA, apiKey);
  report('tests schema', tests);
  if (tests.ok) {
    const result = acceptAiTests(parsedJson(tests.text), seed, 'verify-gemini-examination');
    const reasons = result.discards.map((d) => d.reason).join(', ') || 'none';
    console.log(
      `  acceptAiTests: source ${result.source}, accepted/total ${result.testCases.length}, ` +
        `fallbackReason ${result.fallbackReason ?? 'none'}, discards ${result.discards.length} (${reasons})`,
    );
    if (result.source === 'DETERMINISTIC_FALLBACK') failures++;
  } else {
    failures++;
  }

  const autopsy = await callOnce(ai, model, autopsyInput, AUTOPSY_RESPONSE_SCHEMA, apiKey);
  report('autopsy schema', autopsy);
  if (autopsy.ok) {
    const parsed = RawAutopsy.safeParse(parsedJson(autopsy.text));
    if (parsed.success) {
      console.log(
        `  RawAutopsy: accepted (evidence ${parsed.data.evidence.length}, ` +
          `code example ${parsed.data.codeExample === undefined ? 'absent' : 'present'})`,
      );
    } else {
      failures++;
      const issues = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.code}`);
      console.log(
        `  RawAutopsy: rejected, ${issues.length} issue(s): ${issues.slice(0, 8).join('; ')}`,
      );
    }
  } else {
    failures++;
  }

  console.log(`\n${failures === 0 ? 'GEMINI OK' : 'GEMINI PROBLEM'}`);
  return failures === 0 ? 0 : 1;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    console.error(`Fatal: ${safeMessage(err, process.env.GEMINI_API_KEY ?? '')}`);
    process.exitCode = 1;
  },
);
