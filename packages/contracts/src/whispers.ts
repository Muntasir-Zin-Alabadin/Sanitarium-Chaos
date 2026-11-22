import type { FailureClass } from './enums';
import type { Finding, TestCase } from './schemas';

// Forensic whispers (design 4.3.4, Req 29.5): templates over recorded findings only, each
// tagged "from findings" and linked to its finding id; the single ambient line is tagged
// "atmosphere" and links to nothing. Pure: no clock, no randomness, no I/O.

export type WhisperTag = 'FROM_FINDINGS' | 'ATMOSPHERE';

/** Visible tag text of each kind of whisper. */
export const WHISPER_TAG_TEXT: Readonly<Record<WhisperTag, string>> = {
  FROM_FINDINGS: 'from findings',
  ATMOSPHERE: 'atmosphere',
};

/** The ambient line: decorative, states no recorded fact. */
export const WHISPER_ATMOSPHERE = 'The corridor lights hum. Somewhere, a gurney rolls on its own.';

/** Test name used when the finding's TestCase is not in the view. */
export const WHISPER_UNKNOWN_TEST = 'an unnamed test';

export interface Whisper {
  readonly key: string;
  readonly tag: WhisperTag;
  readonly text: string;
  /** The finding this whisper is about; null only for the ambient line. */
  readonly findingId: string | null;
}

/** The fields of a recorded finding a whisper reads (a FindingView fits). */
export type WhisperFinding = Pick<
  Finding,
  'id' | 'testCaseId' | 'failureClass' | 'isPrimary' | 'resetEpoch'
> & { readonly actual: Pick<Finding['actual'], 'status'> };

export interface WhisperInput {
  /** Findings of the latest terminal Examination, in recorded order. */
  readonly findings: readonly WhisperFinding[];
  readonly testCases: readonly Pick<TestCase, 'id' | 'name'>[];
  /** Current reset epoch of the Patient: findings before it get no whisper. */
  readonly currentResetEpoch: number;
}

type WhisperedClass = Exclude<FailureClass, 'VALID_REJECTION'>;

const TEMPLATES: Readonly<Record<WhisperedClass, (name: string, status: number) => string>> = {
  UNEXPECTED_CRASH: (name, status) =>
    `Telemetry lost: "${name}" returned ${status}. Unhandled server error observed.`,
  POTENTIAL_SECURITY_ISSUE: (name, status) =>
    `Something answered back: "${name}" returned ${status}. Potential security issue.`,
  IMPROPER_VALIDATION: (name, status) =>
    `The chart does not add up: "${name}" returned ${status}. Improper validation.`,
  SUSPICIOUS_ACCEPTANCE: (name, status) =>
    `The door was left open: "${name}" returned ${status}. Suspicious acceptance.`,
};

/**
 * One whisper per recorded finding of the current reset epoch with a class other than
 * VALID_REJECTION (the primary finding first, then recorded order), then the ambient line.
 */
export function deriveWhispers(input: WhisperInput): Whisper[] {
  const names = new Map(input.testCases.map((t) => [t.id, t.name]));
  const eligible = input.findings.filter(
    (f) => f.failureClass !== 'VALID_REJECTION' && f.resetEpoch >= input.currentResetEpoch,
  );
  const ordered = [...eligible.filter((f) => f.isPrimary), ...eligible.filter((f) => !f.isPrimary)];
  const whispers: Whisper[] = ordered.map((f) => {
    const template = TEMPLATES[f.failureClass as WhisperedClass];
    return {
      key: `finding-${f.id}`,
      tag: 'FROM_FINDINGS',
      text: template(names.get(f.testCaseId) ?? WHISPER_UNKNOWN_TEST, f.actual.status),
      findingId: f.id,
    };
  });
  whispers.push({
    key: 'atmosphere',
    tag: 'ATMOSPHERE',
    text: WHISPER_ATMOSPHERE,
    findingId: null,
  });
  return whispers;
}
