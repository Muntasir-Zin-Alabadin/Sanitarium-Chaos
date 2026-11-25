import { CATEGORIES } from './categories.js';
import { generatePayloads, OVERSIZED_LENGTH, SQL_CANARY, type Body } from './payloads.js';

describe('generatePayloads', () => {
  const baseline: Body = { username: 'alice', amount: 10 };

  it('produces exactly one payload per category, in category order', () => {
    const payloads = generatePayloads(baseline);
    expect(payloads.map((p) => p.category)).toEqual([...CATEGORIES]);
  });

  it('does not mutate the baseline object', () => {
    const original = { username: 'alice', amount: 10 };
    const snapshot = JSON.stringify(original);
    generatePayloads(original);
    expect(JSON.stringify(original)).toBe(snapshot);
  });

  it('MISSING_REQUIRED drops the first field', () => {
    const { body } = generatePayloads(baseline).find((p) => p.category === 'MISSING_REQUIRED')!;
    expect(Object.hasOwn(body, 'username')).toBe(false);
    expect(body['amount']).toBe(10);
  });

  it('NULL_VALUE nulls the first field', () => {
    const { body } = generatePayloads(baseline).find((p) => p.category === 'NULL_VALUE')!;
    expect(body['username']).toBeNull();
  });

  it('TYPE_MISMATCH swaps the first field to a different JSON type', () => {
    const { body } = generatePayloads(baseline).find((p) => p.category === 'TYPE_MISMATCH')!;
    expect(typeof body['username']).not.toBe('string');
  });

  it('NEGATIVE_VALUE sets the first field negative', () => {
    const { body } = generatePayloads(baseline).find((p) => p.category === 'NEGATIVE_VALUE')!;
    expect(body['username']).toBe(-1);
  });

  it('BOUNDARY_VALUE uses the max safe integer', () => {
    const { body } = generatePayloads(baseline).find((p) => p.category === 'BOUNDARY_VALUE')!;
    expect(body['username']).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('NESTED_OBJECT replaces the first field with a nested object', () => {
    const { body } = generatePayloads(baseline).find((p) => p.category === 'NESTED_OBJECT')!;
    expect(typeof body['username']).toBe('object');
  });

  it('OVERSIZED_INPUT emits a ~10 KB string', () => {
    const { body } = generatePayloads(baseline).find((p) => p.category === 'OVERSIZED_INPUT')!;
    expect(typeof body['username']).toBe('string');
    expect((body['username'] as string).length).toBe(OVERSIZED_LENGTH);
  });

  it('MASS_ASSIGNMENT injects isAdmin and role without dropping baseline fields', () => {
    const { body } = generatePayloads(baseline).find((p) => p.category === 'MASS_ASSIGNMENT')!;
    expect(body['isAdmin']).toBe(true);
    expect(body['role']).toBe('admin');
    expect(body['username']).toBe('alice');
  });

  it('SQL_CANARY sets the first field to the inert canary string', () => {
    const { body } = generatePayloads(baseline).find((p) => p.category === 'SQL_CANARY')!;
    expect(body['username']).toBe(SQL_CANARY);
  });

  it('handles an empty baseline by targeting a synthetic field', () => {
    const payloads = generatePayloads({});
    expect(payloads).toHaveLength(CATEGORIES.length);
    const nullPayload = payloads.find((p) => p.category === 'NULL_VALUE')!;
    expect(nullPayload.body['field']).toBeNull();
  });
});
