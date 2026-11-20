import { SEEDS } from '../demo-lab/seed-registry';
import { simulate } from '../demo-lab/sim-engine';
import { matchesExpectedBaseline } from './baseline-match';

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' };

const expected = {
  status: 200,
  contentType: 'application/json',
  bodyAssertions: [
    { path: 'status', equals: 'ok' },
    { path: 'user.name', isType: 'string' as const },
    { path: 'user.name', equalsPayloadPath: 'name' },
  ],
};
const body = JSON.stringify({ status: 'ok', user: { name: 'syn' } });

describe('matchesExpectedBaseline', () => {
  it.each(SEEDS.map((seed) => [seed.seedKey, seed] as const))(
    '%s: the seed baseline matches in both Treatment_States',
    (_key, seed) => {
      for (const state of ['VULNERABLE', 'TREATED'] as const) {
        const outcome = simulate(seed, seed.baselinePayload, state);
        const result = {
          status: outcome.status,
          body: JSON.stringify(outcome.body),
          headers: JSON_HEADERS,
        };
        expect(matchesExpectedBaseline(result, seed.expectedBaseline, seed.baselinePayload)).toBe(
          true,
        );
      }
    },
  );

  it('accepts a result meeting status, content type and every assertion', () => {
    expect(
      matchesExpectedBaseline({ status: 200, body, headers: JSON_HEADERS }, expected, {
        name: 'syn',
      }),
    ).toBe(true);
  });

  it('never assumes 200: another expected status must match exactly', () => {
    const created = { ...expected, status: 201 };
    expect(
      matchesExpectedBaseline({ status: 200, body, headers: JSON_HEADERS }, created, {
        name: 'syn',
      }),
    ).toBe(false);
  });

  it('rejects a wrong content type, a missing path, a wrong value and a non-JSON body', () => {
    const payload = { name: 'syn' };
    expect(
      matchesExpectedBaseline(
        { status: 200, body, headers: { 'content-type': 'text/plain' } },
        expected,
        payload,
      ),
    ).toBe(false);
    expect(
      matchesExpectedBaseline(
        { status: 200, body: JSON.stringify({ status: 'ok' }), headers: JSON_HEADERS },
        expected,
        payload,
      ),
    ).toBe(false);
    expect(
      matchesExpectedBaseline({ status: 200, body, headers: JSON_HEADERS }, expected, {
        name: 'other',
      }),
    ).toBe(false);
    expect(
      matchesExpectedBaseline(
        { status: 200, body: '{"status":', headers: JSON_HEADERS },
        expected,
        payload,
      ),
    ).toBe(false);
  });

  it('reads own properties only', () => {
    const inherited = {
      ...expected,
      bodyAssertions: [{ path: 'toString', isType: 'string' as const }],
    };
    expect(
      matchesExpectedBaseline({ status: 200, body: '{}', headers: JSON_HEADERS }, inherited, {}),
    ).toBe(false);
  });
});
