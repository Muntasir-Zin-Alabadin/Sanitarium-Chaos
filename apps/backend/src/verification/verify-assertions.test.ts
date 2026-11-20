// Verify Cure assertions A1 to A6 and overallVerdict (task 2.23; design 3.8; Req 18.2 to
// 18.5, 18.9). Evidence comes from the pure simulation of each seed, not from fixtures.
import type { TreatmentKind } from '@sanitarium/contracts';

import { SEEDS, type Seed } from '../demo-lab/seed-registry';
import { simulate } from '../demo-lab/sim-engine';
import { overallVerdict, verificationAssertions, type VerifyEvidence } from './verify-assertions';

const HEADERS = { 'content-type': 'application/json; charset=utf-8' };

function evidence(seed: Seed, payload: unknown, state: TreatmentKind, version = 1): VerifyEvidence {
  const outcome = simulate(seed, payload, state);
  return {
    status: outcome.status,
    body: JSON.stringify(outcome.body),
    headers: HEADERS,
    flatline: outcome.flatline,
    meta: { treatmentVersion: version },
  };
}

function run(seed: Seed, state: TreatmentKind, baselineVersion = 1) {
  return verificationAssertions({
    treated: seed.primaryVulnerability.treated,
    expectedBaseline: seed.expectedBaseline,
    baselinePayload: seed.baselinePayload,
    replay: evidence(seed, seed.primaryVulnerability.triggerPayload, state),
    baseline: evidence(seed, seed.baselinePayload, state, baselineVersion),
  });
}

describe('verificationAssertions', () => {
  it.each(SEEDS.map((s) => [s.seedKey, s] as const))(
    '%s: every assertion passes after treatment, in the order A1 to A6',
    (_key, seed) => {
      const assertions = run(seed, 'TREATED');
      expect(assertions.map((a) => a.id)).toEqual([
        'REPLAY_STATUS',
        'REPLAY_NO_CRASH',
        'REPLAY_BODY',
        'BASELINE_STATUS',
        'BASELINE_BODY',
        'STATE_STABLE',
      ]);
      expect(assertions.every((a) => a.passed)).toBe(true);
      expect(overallVerdict(assertions)).toEqual({ result: 'PASS', failed: [] });
    },
  );

  it.each(SEEDS.map((s) => [s.seedKey, s] as const))(
    '%s: an untreated Patient fails the replay assertions only (Req 18.9)',
    (_key, seed) => {
      const verdict = overallVerdict(run(seed, 'VULNERABLE'));
      expect(verdict).toEqual({
        result: 'FAIL',
        failed: ['REPLAY_STATUS', 'REPLAY_NO_CRASH', 'REPLAY_BODY'],
      });
    },
  );

  it('fails STATE_STABLE when the treatment version changed between the two requests', () => {
    const verdict = overallVerdict(run(SEEDS[1]!, 'TREATED', 2));
    expect(verdict).toEqual({ result: 'FAIL', failed: ['STATE_STABLE'] });
  });

  it('fails the body assertions for a body that is not JSON', () => {
    const seed = SEEDS[0]!;
    const broken: VerifyEvidence = {
      status: 400,
      body: '{"error":"VALIDATION_FA',
      headers: HEADERS,
      flatline: false,
      meta: { treatmentVersion: 1 },
    };
    const assertions = verificationAssertions({
      treated: seed.primaryVulnerability.treated,
      expectedBaseline: seed.expectedBaseline,
      baselinePayload: seed.baselinePayload,
      replay: broken,
      baseline: { ...broken, status: seed.expectedBaseline.status },
    });
    const byId = Object.fromEntries(assertions.map((a) => [a.id, a]));
    expect(byId.REPLAY_BODY).toMatchObject({ passed: false, observed: 'body is not JSON' });
    expect(byId.BASELINE_BODY?.passed).toBe(false);
    expect(byId.BASELINE_STATUS?.passed).toBe(true);
  });
});

describe('overallVerdict', () => {
  it('is FAIL for an empty list', () => {
    expect(overallVerdict([])).toEqual({ result: 'FAIL', failed: [] });
  });

  it('lists every failed assertion in order', () => {
    expect(
      overallVerdict([
        { id: 'REPLAY_STATUS', passed: false },
        { id: 'REPLAY_NO_CRASH', passed: true },
        { id: 'STATE_STABLE', passed: false },
      ]),
    ).toEqual({ result: 'FAIL', failed: ['REPLAY_STATUS', 'STATE_STABLE'] });
  });
});
