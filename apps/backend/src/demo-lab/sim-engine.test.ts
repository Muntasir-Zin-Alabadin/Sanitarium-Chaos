// Unit tests of the Demo_Lab simulation engine (task 2.1; design 3.5.3, 3.5.6).
// The 27-payload result table is in seed-results.test.ts (task 2.5).
import { SeedRegistry } from './seed-registry';
import { simulate } from './sim-engine';

const registry = new SeedRegistry();
const login = registry.get('AUTH_LOGIN');
const ledger = registry.get('LEDGER_TRANSFER');
const profile = registry.get('PROFILE_UPDATE');

describe('simulate', () => {
  it('rejects a body that is not a JSON object with 400 in both states', () => {
    for (const payload of [null, [], 'text', 42, true, [{ username: 'demo_nurse' }]]) {
      for (const state of ['VULNERABLE', 'TREATED'] as const) {
        const outcome = simulate(login, payload, state);
        expect(outcome.status).toBe(400);
        expect(outcome.body).toEqual({
          error: 'VALIDATION_FAILED',
          details: [{ field: 'body', message: 'body must be a JSON object' }],
        });
        expect(outcome.flatline).toBe(false);
      }
    }
  });

  it('answers 413 above 1024 serialized bytes, before any field rule', () => {
    const outcome = simulate(login, { password: null, pad: 'x'.repeat(1100) }, 'VULNERABLE');
    expect(outcome.status).toBe(413);
    expect(outcome.matchedVulnerabilityId).toBeNull();
  });

  it('substitutes the numeric trigger value into the Ledger stack trace', () => {
    const outcome = simulate(ledger, { ...ledger.baselinePayload, amount: -7.25 }, 'VULNERABLE');
    expect(outcome.status).toBe(500);
    expect(outcome.flatline).toBe(true);
    expect(outcome.stackTrace?.split('\n')[0]).toBe(
      'RangeError: Ledger invariant violated: debit must be positive (got -7.25)',
    );
    expect(outcome.matchedVulnerabilityId).toBe('LEDGER-NEGATIVE-AMOUNT');
  });

  it('gives the treated 400 for the trigger after treatment, with the vulnerability id', () => {
    const outcome = simulate(login, login.primaryVulnerability.triggerPayload, 'TREATED');
    expect(outcome).toEqual({
      status: 400,
      body: {
        error: 'VALIDATION_FAILED',
        details: [{ field: 'password', message: 'password must be a non-empty string' }],
      },
      flatline: false,
      stackTrace: null,
      matchedVulnerabilityId: 'AUTH-NULL-PASSWORD',
    });
  });

  it('echoes a known Profile role untreated (S1 path) and marks the trigger as matched', () => {
    const outcome = simulate(
      profile,
      { displayName: 'Dr. Synthetic', role: 'admin' },
      'VULNERABLE',
    );
    expect(outcome.status).toBe(200);
    expect(outcome.body).toEqual({
      status: 'UPDATED',
      profile: {
        displayName: 'Dr. Synthetic',
        bio: 'Synthetic bio for demo.',
        notifications: true,
        role: 'admin',
      },
    });
    expect(outcome.matchedVulnerabilityId).toBe('PROFILE-PRIVILEGED-KEY');
    expect(
      simulate(profile, { displayName: 'Dr. Synthetic', role: 'admin' }, 'TREATED').status,
    ).toBe(400);
  });

  it('crashes untreated when a known role comes with another privileged key', () => {
    const outcome = simulate(
      profile,
      { displayName: 'Dr. Synthetic', role: 'viewer', isAdmin: true },
      'VULNERABLE',
    );
    expect(outcome.status).toBe(500);
    expect(outcome.flatline).toBe(true);
  });

  it('builds the Ledger receipt id from the SHA-256 of the serialized payload', () => {
    const outcome = simulate(ledger, ledger.baselinePayload, 'VULNERABLE');
    expect(outcome.status).toBe(201);
    expect(outcome.body).toEqual({
      status: 'POSTED',
      transferId: expect.stringMatching(/^syn-tx-[0-9a-f]{8}$/),
      amount: 25.5,
    });
  });

  it('keeps a __proto__ key as plain data and pollutes no prototype', () => {
    const payload = JSON.parse(
      '{"displayName":"Dr. Synthetic","__proto__":{"polluted":true}}',
    ) as Record<string, unknown>;
    const outcome = simulate(profile, payload, 'VULNERABLE');
    expect(outcome.status).toBe(200);
    const echoed = outcome.body.profile as Record<string, unknown>;
    expect(Object.hasOwn(echoed, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(echoed)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('never mutates the payload and returns bodies that are not shared seed data', () => {
    const payload = structuredClone(profile.primaryVulnerability.triggerPayload);
    const before = JSON.stringify(payload);
    const first = simulate(profile, payload, 'VULNERABLE');
    expect(JSON.stringify(payload)).toBe(before);
    expect(Object.isFrozen(first.body)).toBe(false);
    (first.body as Record<string, unknown>).error = 'changed';
    expect(simulate(profile, payload, 'VULNERABLE').body.error).toBe('INTERNAL_ERROR');
  });

  it('returns 401 for anything but the synthetic credential pair', () => {
    expect(
      simulate(login, { username: 'demo_nurse', password: 'wrong' }, 'VULNERABLE').status,
    ).toBe(401);
    expect(simulate(login, login.baselinePayload, 'VULNERABLE').status).toBe(200);
  });
});
