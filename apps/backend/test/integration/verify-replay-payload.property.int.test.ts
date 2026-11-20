// Property 9 against PostgreSQL 16 (task 2.26; design 3.8; Req 6.7, 16.7, 18.1).
//
// Each case stores a generated payload as the Original_Payload of a new primary finding in a
// completed Examination, then runs Verify Cure. The DemoLabExecutor is spied with
// call-through (behavior unchanged); the spy copies the VERIFY_REPLAY input payload at call
// time, keeping own `__proto__` keys. Oracles, independent of the service code:
// - the raw row (`payload::text`, parsed with JSON.parse, which keeps own `__proto__` keys)
//   equals the generated value, so storage is exact;
// - the payload the executor received equals that raw row, key by key with Object.hasOwn,
//   so the replay applies no parse, copy or redaction.
// Generated payloads: null, nested objects and arrays, strings up to 2048 characters,
// secret-looking keys and values a redactor would mask, and own `__proto__`, `constructor`
// keys; at most 4096 bytes (stored TestCase limit). JSON has no -0, and PostgreSQL rejects
// U+0000 and lone surrogates (outside the contract, `isStorableText`).
// Bug found and fixed (task 2.26): Prisma's Json input serializer dropped own `__proto__`
// keys on write ({"":{"__proto__":{}}} was stored as {"":{}}). Writers now follow the
// `createMany` with `exactPayloadStatement` (test-case.mapper), which the fixture also uses.
// Second bug (seed -393839682, {"":{"__proto__":null}}): the same serializer threw a
// TypeError on an own `__proto__: null`, so `createMany` failed before the exact write.
// `testCaseData` now stores a `{}` placeholder and never hands the payload to Prisma.
import { randomBytes, randomUUID } from 'node:crypto';
import fc from 'fast-check';
import {
  isStorableText,
  jsonByteLength,
  type JsonValue,
  type SeedKey,
  SessionView,
} from '@sanitarium/contracts';
import request from 'supertest';
import { DemoLabExecutor } from '../../src/demo-lab/demo-lab.executor';
import { PrismaService } from '../../src/prisma/prisma.service';
import { VerificationService } from '../../src/verification/verification.service';
import { insertFinding } from '../helpers/finding-fixture';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const HEADER = 'X-Session-Token';
const SEED_KEYS: SeedKey[] = ['AUTH_LOGIN', 'LEDGER_TRANSFER', 'PROFILE_UPDATE'];

const charArb = fc.string({ unit: 'binary', minLength: 1, maxLength: 1 }).filter(isStorableText);
const textArb = (maxLength: number) => fc.string({ unit: charArb, maxLength });

const keyArb = fc.oneof(
  { weight: 6, arbitrary: textArb(12) },
  {
    weight: 3,
    arbitrary: fc.constantFrom(
      '__proto__',
      'constructor',
      'prototype',
      'password',
      'authorization',
      'token',
      'apiKey',
      'amount',
      'role',
    ),
  },
);

const leafArb = fc.oneof(
  textArb(40),
  // Long strings, up to the accepted 2048-character limit.
  fc.integer({ min: 200, max: 2048 }).map((n) => 'q'.repeat(n)),
  // Values a redactor would mask; the replay must keep them.
  fc.constantFrom(
    'Bearer synthetic-demo-value',
    'nurse.synthetic@example.test',
    'postgresql://demo-host/db',
    'password=synthetic',
  ),
  fc.maxSafeInteger(),
  fc
    .double({ min: -1e12, max: 1e12, noNaN: true, noDefaultInfinity: true })
    .filter((n) => !Object.is(n, -0)),
  fc.boolean(),
  fc.constant(null),
);

/** JSON values up to depth 4, objects built with own (possibly `__proto__`) keys. */
const { json: jsonArb } = fc.letrec<{ json: unknown }>((tie) => ({
  json: fc.oneof(
    { depthSize: 'small', maxDepth: 4 },
    leafArb,
    fc.array(tie('json'), { maxLength: 4 }),
    fc
      .array(fc.tuple(keyArb, tie('json')), { maxLength: 4 })
      .map((entries) => Object.fromEntries(entries)),
  ),
}));

const payloadArb = fc
  .array(fc.tuple(keyArb, jsonArb), { maxLength: 6 })
  .map((entries) => Object.fromEntries(entries) as Record<string, unknown>)
  .filter((payload) => jsonByteLength(payload as JsonValue) <= 4096);

/** Deep equality on JSON values over own enumerable keys only (order-insensitive). */
function sameJson(a: unknown, b: unknown): boolean {
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return Object.is(a, b);
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, i) => sameJson(item, b[i]))
    );
  }
  const keysA = Object.keys(a).sort();
  const keysB = Object.keys(b).sort();
  if (keysA.length !== keysB.length || keysA.some((k, i) => k !== keysB[i])) return false;
  return keysA.every(
    (k) =>
      Object.hasOwn(b, k) &&
      sameJson(
        Object.getOwnPropertyDescriptor(a, k)!.value,
        Object.getOwnPropertyDescriptor(b, k)!.value,
      ),
  );
}

/** Copy that keeps own `__proto__` keys as own data properties (unlike structuredClone). */
function ownCopy(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(ownCopy);
  return Object.fromEntries(
    Object.keys(value).map((k) => [k, ownCopy(Object.getOwnPropertyDescriptor(value, k)!.value)]),
  );
}

/** Own `__proto__` keys anywhere in the value. */
function countOwnProto(value: unknown): number {
  if (value === null || typeof value !== 'object') return 0;
  if (Array.isArray(value)) return value.reduce<number>((n, v) => n + countOwnProto(v), 0);
  return Object.keys(value).reduce(
    (n, k) =>
      n +
      (k === '__proto__' ? 1 : 0) +
      countOwnProto(Object.getOwnPropertyDescriptor(value, k)!.value),
    0,
  );
}

describeWithDatabase('Property 9 (replay uses the stored Original_Payload)', () => {
  const db = useTestDatabase();
  let testApp: TestApp;
  let sessionId: string;
  const exams: { patientId: string; examinationId: string }[] = [];

  beforeAll(async () => {
    testApp = await createTestApp({ overrides: [{ token: PrismaService, useValue: db().prisma }] });
    const token = randomBytes(32).toString('base64url');
    const created = SessionView.parse(
      (await request(testApp.server).post('/sessions').set(HEADER, token).send({})).body,
    );
    sessionId = created.sessionId;
    for (const seedKey of SEED_KEYS) {
      const patientId = created.patients.find((p) => p.seedKey === seedKey)!.id;
      const res = await request(testApp.server)
        .post('/examinations')
        .set(HEADER, token)
        .send({ patientId, clientRequestId: randomUUID() });
      expect(res.status).toBe(200);
      exams.push({ patientId, examinationId: (res.body as { id: string }).id });
    }
  });

  afterAll(async () => {
    await testApp?.close();
  });

  // Feature: sanitarium-chaos, Property 9: Replay uses the stored Original_Payload
  // **Validates: Requirements 6.7, 16.7, 18.1**
  it('hands the executor a payload deep-equal to the stored row, unredacted', async () => {
    const { prisma } = db();
    const service = testApp.moduleRef.get(VerificationService);
    const executor = testApp.moduleRef.get(DemoLabExecutor);
    const original = executor.execute.bind(executor);
    const replayed: unknown[] = [];
    const spy = jest.spyOn(executor, 'execute').mockImplementation((input, context) => {
      if (input.kind === 'VERIFY_REPLAY') replayed.push(ownCopy(input.payload));
      return original(input, context);
    });
    let ordinal = 1000;
    let withProto = 0;
    try {
      await fc.assert(
        fc.asyncProperty(
          fc.nat({ max: SEED_KEYS.length - 1 }),
          payloadArb,
          async (examIndex, payload) => {
            const exam = exams[examIndex]!;
            ordinal += 1;
            const { findingId, testCaseId } = await insertFinding(prisma, {
              sessionId,
              patientId: exam.patientId,
              examinationId: exam.examinationId,
              ordinal,
              payload,
              isPrimary: true,
              failureClass: 'UNEXPECTED_CRASH',
            });
            const rows = await prisma.$queryRaw<{ payload: string }[]>`
              SELECT payload::text AS payload FROM test_case WHERE id = ${testCaseId}::uuid`;
            const stored = JSON.parse(rows[0]!.payload) as unknown;
            expect({ storedRowEqualsGenerated: sameJson(stored, payload) }).toEqual({
              storedRowEqualsGenerated: true,
            });

            replayed.length = 0;
            const response = await service.verify(sessionId, findingId);
            expect(response.result).not.toBe('NOT_COVERED');

            expect(replayed).toHaveLength(1);
            expect({
              replayEqualsStoredRow: sameJson(replayed[0], stored),
              replayOwnProtoKeys: countOwnProto(replayed[0]),
            }).toEqual({ replayEqualsStoredRow: true, replayOwnProtoKeys: countOwnProto(stored) });
            if (countOwnProto(stored) > 0) withProto += 1;
          },
        ),
        { numRuns: 100 },
      );
    } finally {
      spy.mockRestore();
    }
    // Guard against a vacuous pass: own `__proto__` keys were exercised.
    expect(withProto).toBeGreaterThanOrEqual(5);
  }, 600_000);
});
