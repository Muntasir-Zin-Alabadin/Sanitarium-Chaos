// Shared building blocks of the three Demo_Lab seeds (design 3.5.5, 3.5.6).
import { TestCategory, type ExpectedOutcome } from '@sanitarium/contracts';

/** P0 contract: every category expects a client error (any 4xx) for all three seeds. */
export function rejectEveryCategory(): Record<TestCategory, ExpectedOutcome> {
  const reject: ExpectedOutcome = { kind: 'REJECT_CLIENT_ERROR', statusMin: 400, statusMax: 499 };
  const contract = {} as Record<TestCategory, ExpectedOutcome>;
  for (const category of TestCategory.options) contract[category] = { ...reject };
  return contract;
}

/** Response body of a treated Primary_Vulnerability and of a validation rule. */
export function validationFailed(field: string, message: string) {
  return { error: 'VALIDATION_FAILED', details: [{ field, message }] };
}

/** Each line after the first is indented like a Node stack frame. */
export function stack(...lines: string[]): string {
  return lines.map((line, index) => (index === 0 ? line : `    ${line}`)).join('\n');
}
