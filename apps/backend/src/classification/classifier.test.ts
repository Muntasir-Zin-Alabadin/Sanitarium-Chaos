import type { ExpectedOutcome } from '@sanitarium/contracts';

import { classify, echoedPrivilegedKey } from './classifier';

const REJECT: ExpectedOutcome = { kind: 'REJECT_CLIENT_ERROR', statusMin: 400, statusMax: 499 };
const NO_5XX: ExpectedOutcome = { kind: 'NO_SERVER_ERROR' };
const SEED = { privilegedKeys: ['role', 'isAdmin', 'isVerified', 'permissions'] };

const body = (value: unknown) => JSON.stringify(value);

describe('classify (design 3.5.5 rule table)', () => {
  it('S1: MASS_ASSIGNMENT 2xx echoing a sent privileged key is POTENTIAL_SECURITY_ISSUE', () => {
    const out = classify(
      { category: 'MASS_ASSIGNMENT', expectedOutcome: REJECT, payload: { role: 'admin' } },
      {
        status: 200,
        body: body({ status: 'UPDATED', profile: { role: 'admin' } }),
        flatline: false,
      },
      SEED,
    );
    expect(out).toMatchObject({
      failureClass: 'POTENTIAL_SECURITY_ISSUE',
      ruleId: 'S1',
      severity: 'HIGH',
      confidence: 'MEDIUM',
    });
    expect(out.justification).toContain('potential');
  });

  it('S1 needs the echo of a sent value: a default role in the body is not evidence', () => {
    const out = classify(
      { category: 'MASS_ASSIGNMENT', expectedOutcome: REJECT, payload: { isOwner: true } },
      { status: 200, body: body({ profile: { role: 'viewer', isOwner: true } }), flatline: false },
      SEED,
    );
    expect(out.ruleId).toBe('C3');
  });

  it('S2: SQL-like error text is POTENTIAL_SECURITY_ISSUE, even on a 400', () => {
    const out = classify(
      { category: 'SQL_CANARY', expectedOutcome: REJECT, payload: {} },
      {
        status: 400,
        body: body({ detail: 'unterminated quoted string at or near "x\'" (SQLSTATE 42601)' }),
        flatline: false,
      },
      SEED,
    );
    expect(out).toMatchObject({
      failureClass: 'POTENTIAL_SECURITY_ISSUE',
      ruleId: 'S2',
      severity: 'MEDIUM',
      confidence: 'HIGH',
    });
  });

  it('C1: a 5xx or a flatline is UNEXPECTED_CRASH, worded as an unhandled server error', () => {
    for (const r of [
      { status: 500, flatline: true },
      { status: 503, flatline: false },
      { status: 200, flatline: true },
    ]) {
      const out = classify(
        { category: 'NULL_VALUE', expectedOutcome: REJECT, payload: {} },
        { ...r, body: body({ error: 'INTERNAL_ERROR' }) },
        SEED,
      );
      expect(out).toMatchObject({
        failureClass: 'UNEXPECTED_CRASH',
        ruleId: 'C1',
        severity: 'HIGH',
        confidence: 'HIGH',
      });
      expect(out.justification).toContain('unhandled server error observed');
      expect(out.justification).not.toMatch(/vulnerab/i);
    }
  });

  it('C2: expected 4xx and received 4xx is VALID_REJECTION', () => {
    const out = classify(
      { category: 'MISSING_REQUIRED', expectedOutcome: REJECT, payload: {} },
      { status: 413, body: body({ error: 'PAYLOAD_TOO_LARGE' }), flatline: false },
      SEED,
    );
    expect(out).toMatchObject({
      failureClass: 'VALID_REJECTION',
      ruleId: 'C2',
      severity: 'INFO',
      confidence: 'HIGH',
    });
  });

  it.each(['MASS_ASSIGNMENT', 'SQL_CANARY', 'NESTED_OBJECT'] as const)(
    'C3: expected 4xx but %s accepted is SUSPICIOUS_ACCEPTANCE',
    (category) => {
      const out = classify(
        { category, expectedOutcome: REJECT, payload: {} },
        { status: 302, body: '', flatline: false },
        SEED,
      );
      expect(out).toMatchObject({
        failureClass: 'SUSPICIOUS_ACCEPTANCE',
        ruleId: 'C3',
        severity: 'MEDIUM',
        confidence: 'MEDIUM',
      });
    },
  );

  it('C4: expected 4xx but another category accepted is IMPROPER_VALIDATION', () => {
    const out = classify(
      { category: 'BOUNDARY_VALUE', expectedOutcome: REJECT, payload: {} },
      { status: 201, body: body({ status: 'POSTED' }), flatline: false },
      SEED,
    );
    expect(out).toMatchObject({
      failureClass: 'IMPROPER_VALIDATION',
      ruleId: 'C4',
      severity: 'MEDIUM',
      confidence: 'HIGH',
    });
  });

  it('C5: expected NO_SERVER_ERROR and below 500 is VALID_REJECTION', () => {
    for (const status of [200, 400]) {
      const out = classify(
        { category: 'TYPE_MISMATCH', expectedOutcome: NO_5XX, payload: {} },
        { status, body: '{}', flatline: false },
        SEED,
      );
      expect(out).toMatchObject({
        failureClass: 'VALID_REJECTION',
        ruleId: 'C5',
        severity: 'INFO',
        confidence: 'MEDIUM',
      });
      expect(out.justification).toContain('handled without server error');
    }
  });

  it('treats a truncated (non-JSON) body as no echo evidence', () => {
    expect(
      echoedPrivilegedKey({ role: 'admin' }, '{"profile":{"role":"adm', SEED.privilegedKeys),
    ).toBe(null);
  });
});
