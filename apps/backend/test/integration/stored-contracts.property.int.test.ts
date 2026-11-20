// Property 8 against PostgreSQL 16 (task 2.22; design 5.2; Req 10.8, 15.2, 32.3.7).
// Each case writes one TestCase, one ExecutionResult and one AutopsyReport with the
// production mappers (test-case.mapper, execution-result.mapper, finding-view.mapper), reads
// the rows back, maps them to the contract shape, parses with the strict Zod schema and
// compares with the original value.
//
// "Valid" means a value the contract schema produced (`Schema.parse` output). Zod record
// parsing drops an own `__proto__` key, so such a key is never part of a valid value: the
// generators may emit one, and the original is the parsed copy without it. Exact storage of
// a raw `__proto__` payload key for replay is Property 9. JSON has no negative zero, so
// generated JSON numbers exclude -0 (the property's number domain: finite, safe range).
// ExecutionResult `id` and `createdAt` are assigned by the database; the oracle takes them
// from the inserted row and checks every other field against the generated draft.
// Bugs found and fixed in the contracts (task 2.22): the schemas accepted U+0000 and lone
// surrogates (jsonb and varchar reject or alter them), counters above the `integer` range,
// and a 65 to 80 character matchedVulnerabilityId (column varchar(64)).
import { randomBytes, randomUUID } from 'node:crypto';
import fc from 'fast-check';
import {
  AutopsyReport,
  ExecutionKind,
  ExecutionMode,
  ExecutionResult,
  ExecutorKind,
  FallbackReason,
  GenSource,
  Confidence,
  SessionView,
  Severity,
  TestCase,
  TestCategory,
  TreatmentKind,
  PG_INT_MAX,
  isStorableText,
  jsonByteLength,
  type JsonValue,
} from '@sanitarium/contracts';
import request from 'supertest';
import {
  exactPayloadStatement,
  toTestCaseView,
  testCaseData,
} from '../../src/examination/test-case.mapper';
import {
  executionResultData,
  toExecutionResultView,
} from '../../src/execution/execution-result.mapper';
import { ExecutionResultDraft } from '../../src/execution/executor.port';
import { autopsyReportData, toAutopsyView } from '../../src/findings/finding-view.mapper';
import { PrismaService } from '../../src/prisma/prisma.service';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const HEADER = 'X-Session-Token';

/**
 * Any Unicode code point PostgreSQL stores unchanged, as one string unit. U+0000 and lone
 * surrogates are outside the contract (`isStorableText`); the first run of this property
 * found that the schemas accepted them and the insert failed.
 */
const charArb = fc.string({ unit: 'binary', minLength: 1, maxLength: 1 }).filter(isStorableText);
/** Counter columns are PostgreSQL `integer`. */
const counterArb = fc.oneof(fc.nat({ max: 1000 }), fc.integer({ min: 0, max: PG_INT_MAX }));
const text = (maxLength: number, minLength = 0) =>
  fc.string({ unit: charArb, minLength, maxLength });

const jsonNumberArb = fc.oneof(
  fc.maxSafeInteger(),
  fc
    .double({
      min: -Number.MAX_SAFE_INTEGER,
      max: Number.MAX_SAFE_INTEGER,
      noNaN: true,
      noDefaultInfinity: true,
    })
    .filter((n) => !Object.is(n, -0)),
);

const keyArb = fc.oneof(
  { weight: 8, arbitrary: text(16) },
  { weight: 1, arbitrary: fc.constantFrom('__proto__', 'constructor', 'toString') },
);

/** JSON values up to depth 3, objects built with own (possibly `__proto__`) keys. */
const { json: jsonArb } = fc.letrec<{ json: unknown }>((tie) => ({
  json: fc.oneof(
    { depthSize: 'small', maxDepth: 3 },
    text(40),
    jsonNumberArb,
    fc.boolean(),
    fc.constant(null),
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

const testCaseArb = fc
  .record(
    {
      ordinal: fc.integer({ min: 1, max: 10 }),
      name: text(80, 1),
      category: fc.constantFrom(...TestCategory.options),
      payload: payloadArb,
      purpose: text(240),
      securityConcern: text(240),
      expectedOutcome: fc.constantFrom(
        { kind: 'REJECT_CLIENT_ERROR' as const, statusMin: 400 as const, statusMax: 499 as const },
        { kind: 'NO_SERVER_ERROR' as const },
      ),
      source: fc.constantFrom(...GenSource.options),
      aiNote: text(300),
    },
    {
      requiredKeys: [
        'ordinal',
        'name',
        'category',
        'payload',
        'purpose',
        'securityConcern',
        'expectedOutcome',
        'source',
      ],
    },
  )
  .map((candidate) => TestCase.safeParse({ ...candidate, id: randomUUID() }))
  .filter((parsed) => parsed.success)
  .map((parsed) => parsed.data!);

const draftArb = fc
  .record({
    kind: fc.constantFrom(...ExecutionKind.options),
    status: fc.integer({ min: 100, max: 599 }),
    body: text(8192),
    bodyTruncated: fc.boolean(),
    headers: fc.dictionary(keyArb, text(120), { maxKeys: 3 }),
    latencyMs: fc.double({ min: 0, max: 1e9, noNaN: true, noDefaultInfinity: true }),
    flatline: fc.boolean(),
    stackTrace: fc.option(text(4096), { nil: null }),
    meta: fc.record({
      executorKind: fc.constantFrom(...ExecutorKind.options),
      executionMode: fc.constantFrom(...ExecutionMode.options),
      matchedVulnerabilityId: fc.option(text(64), { nil: null }),
      treatmentState: fc.constantFrom(...TreatmentKind.options),
      treatmentVersion: counterArb,
      resetEpoch: counterArb,
    }),
  })
  .map((candidate) => ExecutionResultDraft.safeParse(candidate))
  .filter((parsed) => parsed.success)
  .map((parsed) => parsed.data!);

const autopsyArb = fc
  .record(
    {
      probableRootCause: text(600),
      evidence: fc.array(text(300), { maxLength: 6 }),
      interpretation: text(800),
      severity: fc.constantFrom(...Severity.options),
      confidence: fc.constantFrom(...Confidence.options),
      remediation: text(800),
      codeExample: fc.record({
        before: text(2000),
        after: text(2000),
        isExactPatch: fc.boolean(),
      }),
      forensicCommentary: text(400),
      source: fc.constantFrom(...GenSource.options),
      fallbackReason: fc.option(fc.constantFrom(...FallbackReason.options), { nil: null }),
    },
    {
      requiredKeys: [
        'probableRootCause',
        'evidence',
        'interpretation',
        'severity',
        'confidence',
        'remediation',
        'forensicCommentary',
        'source',
        'fallbackReason',
      ],
    },
  )
  .map((candidate) => AutopsyReport.safeParse(candidate))
  .filter((parsed) => parsed.success)
  .map((parsed) => parsed.data!);

describeWithDatabase('Property 8 (stored contracts round-trip)', () => {
  const db = useTestDatabase();
  let testApp: TestApp;
  let sessionId: string;
  let patientId: string;

  beforeAll(async () => {
    testApp = await createTestApp({ overrides: [{ token: PrismaService, useValue: db().prisma }] });
    const token = randomBytes(32).toString('base64url');
    const created = await request(testApp.server).post('/sessions').set(HEADER, token).send({});
    expect(created.status).toBe(201);
    const session = SessionView.parse(created.body);
    sessionId = session.sessionId;
    patientId = session.patients[0]!.id;
  });

  afterAll(async () => {
    await testApp?.close();
  });

  // Feature: sanitarium-chaos, Property 8: Stored contracts round-trip
  // **Validates: Requirements 10.8, 15.2, 32.3.7**
  it('TestCase, ExecutionResult and AutopsyReport read back deep-equal through PostgreSQL', async () => {
    const { prisma } = db();
    await fc.assert(
      fc.asyncProperty(testCaseArb, draftArb, autopsyArb, async (testCase, draft, report) => {
        const exam = await prisma.examination.create({
          data: {
            sessionId,
            patientId,
            clientRequestId: randomUUID(),
            status: 'COMPLETED',
            resetEpoch: 0,
            treatmentVersionAtStart: 0,
          },
          select: { id: true },
        });
        const examinationId = exam.id;

        // TestCase: the orchestrator's write path (createMany with testCaseData, which stores
        // a `{}` placeholder, then exactPayloadStatement in the same transaction).
        await prisma.$transaction([
          prisma.testCase.createMany({
            data: [testCaseData(testCase, { sessionId, examinationId })],
          }),
          exactPayloadStatement(prisma, [testCase]),
        ]);
        const tcRow = await prisma.testCase.findUniqueOrThrow({ where: { id: testCase.id } });
        expect(TestCase.parse(toTestCaseView(tcRow))).toEqual(testCase);

        // ExecutionResult: draft plus owners in, contract view out.
        const created = await prisma.executionResult.create({
          data: executionResultData(draft, {
            sessionId,
            patientId,
            examinationId,
            testCaseId: testCase.id,
          }),
          select: { id: true },
        });
        const resultRow = await prisma.executionResult.findUniqueOrThrow({
          where: { id: created.id },
        });
        expect(ExecutionResult.parse(toExecutionResultView(resultRow))).toEqual({
          ...draft,
          id: created.id,
          examinationId,
          testCaseId: testCase.id,
          createdAt: resultRow.createdAt.toISOString(),
        });

        // AutopsyReport: stored JSON plus its source columns.
        const finding = await prisma.finding.create({
          data: {
            sessionId,
            patientId,
            examinationId,
            testCaseId: testCase.id,
            resultId: created.id,
            failureClass: 'UNEXPECTED_CRASH',
            ruleId: 'C1',
            severity: 'HIGH',
            confidence: 'HIGH',
            justification: 'Property 8 fixture',
            expected: testCase.expectedOutcome,
            actual: { status: 500, bodyExcerpt: '' },
            deterministicObservation: 'Property 8 fixture',
            isPrimary: false,
            resetEpoch: 0,
          },
          select: { id: true },
        });
        await prisma.autopsyReport.create({
          data: autopsyReportData(sessionId, finding.id, report),
          select: { id: true },
        });
        const autopsyRow = await prisma.autopsyReport.findUniqueOrThrow({
          where: { findingId: finding.id },
        });
        expect([autopsyRow.source, autopsyRow.fallbackReason]).toEqual([
          report.source,
          report.fallbackReason,
        ]);
        expect(AutopsyReport.parse(toAutopsyView(autopsyRow)['report'])).toEqual(report);
      }),
      { numRuns: 100 },
    );
  }, 600_000);
});
