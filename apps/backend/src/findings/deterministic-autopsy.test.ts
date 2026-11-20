// Rule-based AutopsyReport (task 2.21; design 3.7.6, 3.7.7; Req 14.4, 14.7, 15.2 to 15.4, 15.9).
import { AutopsyReport } from '@sanitarium/contracts';

import { SEEDS } from '../demo-lab/seed-registry';
import { type AutopsyInput, deterministicAutopsy } from './deterministic-autopsy';

const ledger = SEEDS.find((s) => s.seedKey === 'LEDGER_TRANSFER')!;
const REJECT = { kind: 'REJECT_CLIENT_ERROR', statusMin: 400, statusMax: 499 } as const;

function crashInput(overrides: Partial<AutopsyInput> = {}): AutopsyInput {
  return {
    finding: {
      failureClass: 'UNEXPECTED_CRASH',
      ruleId: 'C1',
      severity: 'HIGH',
      confidence: 'HIGH',
      justification:
        'Rule C1: simulated fault (flatline) with status 500; unhandled server error observed.',
      expected: REJECT,
      actualStatus: 500,
      deterministicObservation: 'The NEGATIVE_VALUE test received status 500.',
      isPrimary: true,
    },
    category: 'NEGATIVE_VALUE',
    flatline: true,
    stackTrace: 'RangeError: Ledger invariant violated\n    at LedgerService.postDebit',
    seed: ledger,
    sourceContext: ledger.sourceContext,
    fallbackReason: 'NOT_CONFIGURED',
    ...overrides,
  };
}

describe('deterministicAutopsy', () => {
  it('builds the primary report from the seed template with the exact source patch', () => {
    const report = deterministicAutopsy(crashInput());
    expect(AutopsyReport.safeParse(report).success).toBe(true);
    expect(report).toMatchObject({
      probableRootCause: ledger.autopsyTemplate.rootCause,
      remediation: ledger.autopsyTemplate.remediation,
      severity: 'HIGH',
      confidence: 'HIGH',
      source: 'DETERMINISTIC_FALLBACK',
      fallbackReason: 'NOT_CONFIGURED',
      codeExample: {
        before: ledger.sourceContext.before,
        after: ledger.sourceContext.after,
        isExactPatch: true,
      },
    });
    expect(report.evidence).toContain(ledger.autopsyTemplate.evidenceHint);
    expect(report.evidence).toContain(
      'Recorded synthetic stack trace: RangeError: Ledger invariant violated',
    );
    expect(report.forensicCommentary).toContain('Unhandled server error observed.');
    expect(JSON.stringify(report)).not.toMatch(/vulnerability/i);
  });

  it('is deterministic for equal input', () => {
    expect(deterministicAutopsy(crashInput())).toEqual(deterministicAutopsy(crashInput()));
  });

  it('gives a non-primary finding a framework suggestion, never an exact patch', () => {
    const report = deterministicAutopsy(
      crashInput({
        finding: {
          ...crashInput().finding,
          failureClass: 'POTENTIAL_SECURITY_ISSUE',
          ruleId: 'S2',
          severity: 'MEDIUM',
          justification: 'Rule S2: the status 400 response contains SQL-like database error text.',
          actualStatus: 400,
          isPrimary: false,
        },
        category: 'SQL_CANARY',
        flatline: false,
        stackTrace: null,
      }),
    );
    expect(report.codeExample?.isExactPatch).toBe(false);
    expect(report.codeExample?.after).toContain('Framework suggestion');
    expect(report.probableRootCause).toContain('potential security issue');
    expect(report.interpretation).toContain('does not cover it');
    expect(report.evidence).not.toContain(ledger.autopsyTemplate.evidenceHint);
    // The Original_Payload (here the SQL canary memo) is never part of the report.
    expect(JSON.stringify(report)).not.toContain('DROP TABLE');
  });

  it('marks the suggestion as not an exact patch when no source context exists', () => {
    const report = deterministicAutopsy(crashInput({ sourceContext: null }));
    expect(report.codeExample).toMatchObject({ isExactPatch: false });
    expect(report.codeExample?.before).toContain('No source context');
  });

  it('refuses a VALID_REJECTION finding', () => {
    const input = crashInput();
    expect(() =>
      deterministicAutopsy({
        ...input,
        finding: { ...input.finding, failureClass: 'VALID_REJECTION' },
      }),
    ).toThrow();
  });
});
