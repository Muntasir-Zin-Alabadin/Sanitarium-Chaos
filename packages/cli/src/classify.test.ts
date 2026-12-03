import { BASELINE_FAILED, BASELINE_OK, classify, classifyBaseline } from './classify.js';

describe('classify', () => {
  it.each([
    [500, 'NULL_VALUE', 'UNEXPECTED_CRASH'],
    [503, 'SQL_CANARY', 'UNEXPECTED_CRASH'],
    [400, 'NULL_VALUE', 'VALID_REJECTION'],
    [422, 'MASS_ASSIGNMENT', 'VALID_REJECTION'],
    [499, 'TYPE_MISMATCH', 'VALID_REJECTION'],
    [200, 'MASS_ASSIGNMENT', 'SUSPICIOUS_ACCEPTANCE'],
    [201, 'SQL_CANARY', 'SUSPICIOUS_ACCEPTANCE'],
    [200, 'NEGATIVE_VALUE', 'IMPROPER_VALIDATION'],
    [204, 'OVERSIZED_INPUT', 'IMPROPER_VALIDATION'],
    [101, 'SQL_CANARY', 'IMPROPER_VALIDATION'],
    [302, 'MASS_ASSIGNMENT', 'IMPROPER_VALIDATION'],
  ] as const)('status %i for %s is %s', (status, category, expected) => {
    expect(classify(status, category)).toBe(expected);
  });

  it('labels the baseline BASELINE OK on 2xx, otherwise BASELINE FAILED', () => {
    expect(classifyBaseline(200)).toEqual({ classification: null, note: BASELINE_OK });
    expect(classifyBaseline(201)).toEqual({ classification: null, note: 'BASELINE OK' });
    expect(classifyBaseline(400)).toEqual({ classification: null, note: BASELINE_FAILED });
    expect(classifyBaseline(500)).toEqual({ classification: null, note: BASELINE_FAILED });
    expect(classifyBaseline(301)).toEqual({ classification: null, note: BASELINE_FAILED });
  });
});
