import { BodyAssertion, ExpectedBaseline } from './schemas';

describe('BodyAssertion', () => {
  it('accepts the three variants', () => {
    expect(BodyAssertion.safeParse({ path: 'status', equals: 'ok' }).success).toBe(true);
    expect(BodyAssertion.safeParse({ path: 'loginToken', isType: 'string' }).success).toBe(true);
    expect(
      BodyAssertion.safeParse({ path: 'profile.displayName', equalsPayloadPath: 'displayName' })
        .success,
    ).toBe(true);
  });

  it('rejects mixed variants, unknown keys and unknown types', () => {
    expect(BodyAssertion.safeParse({ path: 'a', equals: 1, isType: 'number' }).success).toBe(false);
    expect(BodyAssertion.safeParse({ path: 'a', equals: 1, extra: true }).success).toBe(false);
    expect(BodyAssertion.safeParse({ path: 'a', isType: 'object' }).success).toBe(false);
    expect(BodyAssertion.safeParse({ path: '', equals: 1 }).success).toBe(false);
    expect(BodyAssertion.safeParse({ path: 'a' }).success).toBe(false);
  });

  it('is used by ExpectedBaseline', () => {
    const parsed = ExpectedBaseline.safeParse({
      status: 200,
      contentType: 'application/json',
      bodyAssertions: [
        { path: 'status', equals: 'ok' },
        { path: 'loginToken', isType: 'string' },
      ],
    });
    expect(parsed.success).toBe(true);
  });
});
