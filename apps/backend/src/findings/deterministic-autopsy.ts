// Rule-based AutopsyReport (design 3.7.6, 3.7.7; Req 14.4, 15.2 to 15.5, 15.7, 15.9).
//
// Pure. Built only from recorded facts: the Classifier rule, severity and confidence of the
// finding, its recorded evidence, and for the Primary_Vulnerability finding the seed's
// `autopsyTemplate` plus the stored source context before and after (an exact patch for the
// Demo_Lab). Other findings get a framework suggestion that is never marked as an exact
// patch. The report never contains the Original_Payload. The Gemini path (task 4.9) replaces
// the prose fields only when it succeeds; this report is its fallback.
import {
  AutopsyReport,
  type Confidence,
  type ExpectedOutcome,
  type FailureClass,
  type FallbackReason,
  type Severity,
  type SourceContext,
  type TestCategory,
  DEFAULT_LIMITS,
  utf8ByteLength,
} from '@sanitarium/contracts';

import { truncateUtf8 } from '../execution/truncate';

export interface AutopsyFindingInput {
  readonly failureClass: FailureClass;
  readonly ruleId: string;
  readonly severity: Severity;
  readonly confidence: Confidence;
  readonly justification: string;
  readonly expected: ExpectedOutcome;
  readonly actualStatus: number;
  readonly deterministicObservation: string;
  readonly isPrimary: boolean;
}

export interface AutopsySeedInput {
  readonly primaryVulnerability: {
    readonly title: string;
    readonly triggerDescription: string;
  };
  readonly autopsyTemplate: {
    readonly rootCause: string;
    readonly remediation: string;
    readonly evidenceHint: string;
  };
}

export interface AutopsyInput {
  readonly finding: AutopsyFindingInput;
  readonly category: TestCategory;
  readonly flatline: boolean;
  readonly stackTrace: string | null;
  readonly seed: AutopsySeedInput;
  /** Synthetic source context of the Patient; null when none is available (P1). */
  readonly sourceContext: SourceContext | null;
  readonly fallbackReason: FallbackReason;
}

/** Field limits of the AutopsyReport schema (design 3.7.7). */
const LIMITS = {
  rootCause: 600,
  evidence: 300,
  interpretation: 800,
  remediation: 800,
  code: 2000,
  commentary: 400,
} as const;

type Clip = (text: string, max: number) => string;

/** Clips by UTF-8 bytes, which also bounds the UTF-16 length the schema counts. */
const clip: Clip = (text, max) => truncateUtf8(text, max).text;

/**
 * Clips so the field's JSON-escaped UTF-8 size is at most `max` (a quote or newline costs
 * 2 bytes, a control character 6). An escaped character is never smaller than its UTF-8
 * form, so this also satisfies `clip`. With every field bounded this way the serialized
 * report stays far below 16 KB (Property 32): the field limits add up to 8400 bytes.
 */
const clipEscaped: Clip = (text, max) => {
  let size = 0;
  let end = 0;
  for (const char of text) {
    const escaped = utf8ByteLength(JSON.stringify(char)) - 2;
    if (size + escaped > max) break;
    size += escaped;
    end += char.length;
  }
  return text.slice(0, end);
};

function expectedText(expected: ExpectedOutcome): string {
  return expected.kind === 'REJECT_CLIENT_ERROR'
    ? 'a client error (4xx)'
    : 'no server error (below 500)';
}

const CLASS_ROOT_CAUSE: Readonly<Record<Exclude<FailureClass, 'VALID_REJECTION'>, string>> = {
  UNEXPECTED_CRASH:
    'The {category} input passed validation and reached code that threw an error nothing handled, so the request ended in a server error.',
  IMPROPER_VALIDATION:
    'The {category} input was accepted with status {status} although the contract expects a client error; the validation for this input is missing.',
  SUSPICIOUS_ACCEPTANCE:
    'The {category} input was accepted with status {status} although the contract expects a rejection; the endpoint does not limit which structure or keys it accepts.',
  POTENTIAL_SECURITY_ISSUE:
    'The response to the {category} input matched evidence rule {ruleId}; this is a potential security issue, not a confirmed one.',
};

const CLASS_REMEDIATION: Readonly<Record<Exclude<FailureClass, 'VALID_REJECTION'>, string>> = {
  UNEXPECTED_CRASH:
    'Validate this input in a request DTO with class-validator and the global ValidationPipe, so it is rejected with a 400 before the service runs, and map domain errors to client errors instead of letting them escape.',
  IMPROPER_VALIDATION:
    'Add the missing class-validator constraint for this input to the request DTO and keep the global ValidationPipe enabled, so the request is rejected with a 400.',
  SUSPICIOUS_ACCEPTANCE:
    'Use a request DTO with the global ValidationPipe options whitelist and forbidNonWhitelisted, and validate nested objects explicitly, so unexpected keys and structures are rejected with a 400.',
  POTENTIAL_SECURITY_ISSUE:
    'Never copy privileged keys from the request body into stored objects, and return a generic error body instead of database error text.',
};

/** Framework suggestion used when the source context does not contain the exact fix. */
const FRAMEWORK_SUGGESTION = [
  '// Framework suggestion (NestJS), not an exact patch for this file:',
  '// validate the body with a DTO before the handler runs.',
  'app.useGlobalPipes(',
  '  new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),',
  ');',
  '',
  '@Post()',
  'handle(@Body() body: RequestDto) {',
  '  return this.service.handle(body);',
  '}',
].join('\n');

const NO_SOURCE_CONTEXT = '// No source context is available for this Patient.';

function fill(template: string, input: AutopsyInput): string {
  return template
    .replaceAll('{category}', input.category)
    .replaceAll('{status}', String(input.finding.actualStatus))
    .replaceAll('{ruleId}', input.finding.ruleId);
}

function firstLine(text: string): string {
  const index = text.indexOf('\n');
  return index === -1 ? text : text.slice(0, index);
}

/**
 * The rule-based AutopsyReport for a finding that is not VALID_REJECTION (the caller rejects
 * VALID_REJECTION with 400 NOT_APPLICABLE). Deterministic: equal input, equal report.
 */
export function deterministicAutopsy(input: AutopsyInput): AutopsyReport {
  const { finding, seed } = input;
  if (finding.failureClass === 'VALID_REJECTION') {
    throw new Error('a VALID_REJECTION finding has no Autopsy');
  }
  const failureClass = finding.failureClass;

  const evidence = [
    finding.deterministicObservation,
    finding.justification,
    `Observed status ${finding.actualStatus}; expected ${expectedText(finding.expected)}.`,
  ];
  if (input.flatline && input.stackTrace !== null) {
    evidence.push(`Recorded synthetic stack trace: ${firstLine(input.stackTrace)}`);
  }
  if (finding.isPrimary) evidence.push(seed.autopsyTemplate.evidenceHint);

  const interpretation = finding.isPrimary
    ? `Rule-based interpretation: the recorded evidence matches the primary weakness of this Patient, "${seed.primaryVulnerability.title}". ${seed.primaryVulnerability.triggerDescription} The recommended treatment targets this weakness only.`
    : `Rule-based interpretation: rule ${finding.ruleId} classified this result as ${failureClass}. This finding is not the primary weakness of this Patient, so the recommended treatment does not cover it.`;

  const commentary =
    failureClass === 'UNEXPECTED_CRASH'
      ? `Chart note: telemetry flatlined on the ${input.category} test. Unhandled server error observed.`
      : `Chart note: ${failureClass} recorded on the ${input.category} test.`;

  const build = (cut: Clip): AutopsyReport => ({
    probableRootCause: cut(
      finding.isPrimary
        ? seed.autopsyTemplate.rootCause
        : fill(CLASS_ROOT_CAUSE[failureClass], input),
      LIMITS.rootCause,
    ),
    evidence: evidence.slice(0, 6).map((line) => cut(line, LIMITS.evidence)),
    interpretation: cut(interpretation, LIMITS.interpretation),
    severity: finding.severity,
    confidence: finding.confidence,
    remediation: cut(
      finding.isPrimary ? seed.autopsyTemplate.remediation : CLASS_REMEDIATION[failureClass],
      LIMITS.remediation,
    ),
    codeExample:
      input.sourceContext === null
        ? { before: NO_SOURCE_CONTEXT, after: FRAMEWORK_SUGGESTION, isExactPatch: false }
        : finding.isPrimary
          ? {
              before: cut(input.sourceContext.before, LIMITS.code),
              after: cut(input.sourceContext.after, LIMITS.code),
              isExactPatch: true,
            }
          : {
              before: cut(input.sourceContext.before, LIMITS.code),
              after: FRAMEWORK_SUGGESTION,
              isExactPatch: false,
            },
    forensicCommentary: cut(commentary, LIMITS.commentary),
    source: 'DETERMINISTIC_FALLBACK',
    fallbackReason: input.fallbackReason,
  });

  // Byte clipping keeps every normal report unchanged. Text full of characters that JSON
  // escapes (quotes, newlines, control characters) can still push the serialized report
  // past 16 KB; then every field is clipped by its escaped size instead of failing.
  const report = build(clip);
  const fits = utf8ByteLength(JSON.stringify(report)) <= DEFAULT_LIMITS.autopsyReportMaxBytes;
  return AutopsyReport.parse(fits ? report : build(clipEscaped));
}
