// Property 32 against PostgreSQL 16 (task 3.13; design 5.4, 11; Req 7.5, 15.7, 25.4, 25.5).
// One run:
// 1. Truncation. Texts are generated around each stored limit (ASCII up to the limit plus a
//    multi-byte tail, runs of 2-, 3- and 4-byte characters whose size does not divide the
//    limit, and short random text): response body 8192 bytes, stack trace 4096, Finding
//    justification 300 and deterministic observation 600. `truncateUtf8` must equal an
//    independent Buffer oracle (cut at the byte limit, then back off over UTF-8
//    continuation bytes), so the stored value is the longest whole-character prefix within
//    the limit and the flag is true exactly when something was cut. The values are written
//    to their columns and read back unchanged.
// 2. Autopsy. A rule-based AutopsyReport is built from those stored values and a random
//    source context (up to the 4000 characters SourceContext allows); its serialized size is
//    at most 16 KB and every field is within its byte limit, and it round-trips through the
//    database.
// 3. Retention. N (1 to 14) Examinations of one Patient finish one after another, each
//    followed by `ExaminationRetentionService.prune` as the orchestrator does. The newest
//    min(N, 10) are kept, exactly one is deleted per Examination beyond the tenth, the
//    oldest first, `deleted_history_count` equals the total, and the oldest Examination's
//    TestCase, results, Finding, AutopsyReport and Verify Cure attempt go with it.
// Prompt inputs are not covered yet: the prompt builder arrives with Gemini (Phase 4).
import { randomUUID } from 'node:crypto';
import { AutopsyReport, DEFAULT_LIMITS, generateSessionToken } from '@sanitarium/contracts';
import fc from 'fast-check';
import { SEEDS } from '../../src/demo-lab/seed-registry';
import { ExaminationRetentionService } from '../../src/examination/examination-retention.service';
import { truncateUtf8 } from '../../src/execution/truncate';
import { deterministicAutopsy } from '../../src/findings/deterministic-autopsy';
import { autopsyReportData } from '../../src/findings/finding-view.mapper';
import type { PrismaClient } from '../../src/generated/prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { hashSessionToken } from '../../src/session/session-token-hash';
import { SessionService } from '../../src/session/session.service';
import { insertFinding } from '../helpers/finding-fixture';
import { createTestConfig } from '../helpers/test-config';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

/** Stored limits from design 5.2 and 11, written out (the oracle does not read the code). */
const LIMITS = { body: 8192, stack: 4096, justification: 300, observation: 600 } as const;
type Field = keyof typeof LIMITS;
const AUTOPSY_MAX_BYTES = 16 * 1024;
const AUTOPSY_FIELD_MAX = {
  probableRootCause: 600,
  evidence: 300,
  interpretation: 800,
  remediation: 800,
  code: 2000,
  forensicCommentary: 400,
} as const;
const RETAINED = 10;

const bytes = (text: string): number => Buffer.byteLength(text, 'utf8');

/** Independent oracle: cut the UTF-8 bytes at the limit, never inside a character. */
function oracleTruncate(text: string, limit: number): { text: string; truncated: boolean } {
  const buf = Buffer.from(text, 'utf8');
  if (buf.length <= limit) return { text, truncated: false };
  let end = limit;
  // 0b10xxxxxx is a continuation byte: the character starting before it does not fit.
  while (end > 0 && (buf[end]! & 0xc0) === 0x80) end -= 1;
  return { text: buf.subarray(0, end).toString('utf8'), truncated: true };
}

/** Any storable character: no U+0000, no surrogate halves; plus quotes and escapes. */
const charArb: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom('a', 'é', '€', '😀', '"', '\\', '\n', '\u0001'),
  fc
    .integer({ min: 1, max: 0x10ffff })
    .filter((c) => c < 0xd800 || c > 0xdfff)
    .map((c) => String.fromCodePoint(c)),
);

function textAround(limit: number): fc.Arbitrary<string> {
  return fc.oneof(
    // ASCII just below or at the limit, then multi-byte characters across the boundary.
    fc
      .tuple(
        fc.integer({ min: Math.max(0, limit - 6), max: limit }),
        fc.array(charArb, { maxLength: 6 }),
      )
      .map(([n, tail]) => 'x'.repeat(n) + tail.join('')),
    // A run of one multi-byte character; 2, 3 and 4 bytes do not all divide the limit.
    fc
      .tuple(fc.constantFrom('é', '€', '😀'), fc.integer({ min: -2, max: 2 }))
      .map(([c, d]) => c.repeat(Math.max(0, Math.floor(limit / bytes(c)) + d))),
    // Short text, never cut.
    fc.array(charArb, { maxLength: 40 }).map((a) => a.join('')),
  );
}

const runArb = fc.record({
  texts: fc.record({
    body: textAround(LIMITS.body),
    stack: textAround(LIMITS.stack),
    justification: textAround(LIMITS.justification),
    observation: textAround(LIMITS.observation),
  }),
  // Source context (SourceContext allows 4000 characters, P1 makes it user input). Runs of
  // characters that JSON escapes (quote, backslash, control) maximize the serialized size.
  source: fc.record({
    before: fc.oneof(
      fc.array(charArb, { maxLength: 4000 }).map((a) => a.join('')),
      fc
        .tuple(fc.constantFrom('"', '\\', '\u0001', '😀'), fc.integer({ min: 0, max: 4000 }))
        .map(([c, k]) => c.repeat(k)),
    ),
    after: fc.oneof(
      textAround(2000),
      fc
        .tuple(fc.constantFrom('"', '\\', '\u0001'), fc.integer({ min: 0, max: 4000 }))
        .map(([c, k]) => c.repeat(k)),
    ),
  }),
  failureClass: fc.constantFrom(
    'UNEXPECTED_CRASH' as const,
    'IMPROPER_VALIDATION' as const,
    'SUSPICIOUS_ACCEPTANCE' as const,
    'POTENTIAL_SECURITY_ISSUE' as const,
  ),
  isPrimary: fc.boolean(),
  seedIndex: fc.integer({ min: 0, max: 2 }),
  examinations: fc.integer({ min: 1, max: 14 }),
});

describeWithDatabase('Property 32 (stored limits and retention by count)', () => {
  const db = useTestDatabase();
  const prisma = (): PrismaClient => db().prisma;
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await createTestApp({
      config: createTestConfig(),
      overrides: [{ token: PrismaService, useValue: prisma() }],
    });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  const counters = {
    cut: { body: 0, stack: 0, justification: 0, observation: 0 } as Record<Field, number>,
    kept: { body: 0, stack: 0, justification: 0, observation: 0 } as Record<Field, number>,
    backedOff: 0,
    pruned: 0,
  };

  async function newExamination(
    sessionId: string,
    patientId: string,
    secondsAgo: number,
  ): Promise<string> {
    const [row] = await prisma().$queryRaw<{ id: string }[]>`
      INSERT INTO examination (session_id, patient_id, client_request_id, status, reset_epoch,
                               treatment_version_at_start, started_at, finished_at)
      VALUES (${sessionId}::uuid, ${patientId}::uuid, ${randomUUID()}::uuid,
              'COMPLETED'::examination_status, 0, 0,
              now() - make_interval(secs => ${secondsAgo}::double precision), now())
      RETURNING id::text AS id`;
    return row!.id;
  }

  // Feature: sanitarium-chaos, Property 32: Stored text is truncated exactly at its limit and history is retained by count
  // **Validates: Requirements 7.5, 15.7, 25.4, 25.5**
  it('stores each text cut exactly at its byte limit and keeps the newest 10 Examinations', async () => {
    // The written-out limits match the configured defaults.
    expect(DEFAULT_LIMITS.responseBodyMaxBytes).toBe(LIMITS.body);
    expect(DEFAULT_LIMITS.stackTraceMaxBytes).toBe(LIMITS.stack);
    expect(DEFAULT_LIMITS.autopsyReportMaxBytes).toBe(AUTOPSY_MAX_BYTES);
    expect(DEFAULT_LIMITS.examinationsRetainedPerPatient).toBe(RETAINED);

    const sessions = testApp.app.get(SessionService);
    const retention = testApp.app.get(ExaminationRetentionService);

    await fc.assert(
      fc.asyncProperty(runArb, async (run) => {
        // 1. Truncation against the oracle.
        const stored = {} as Record<Field, string>;
        const flags = {} as Record<Field, boolean>;
        for (const field of Object.keys(LIMITS) as Field[]) {
          const limit = LIMITS[field];
          const actual = truncateUtf8(run.texts[field], limit);
          const expected = oracleTruncate(run.texts[field], limit);
          expect(actual).toEqual(expected);
          expect(bytes(actual.text)).toBeLessThanOrEqual(limit);
          if (actual.truncated) {
            counters.cut[field] += 1;
            if (bytes(actual.text) < limit) counters.backedOff += 1;
          } else {
            counters.kept[field] += 1;
          }
          stored[field] = actual.text;
          flags[field] = actual.truncated;
        }

        const { sessionId } = await sessions.createOrResume(
          hashSessionToken(generateSessionToken()),
        );
        const patients = await prisma().patient.findMany({
          where: { sessionId },
          orderBy: { createdAt: 'asc' },
          select: { id: true },
        });
        const patientId = patients[0]!.id;

        // The oldest Examination carries the stored texts and every kind of child row.
        const n = run.examinations;
        const ids: string[] = [await newExamination(sessionId, patientId, n * 60)];
        const oldest = ids[0]!;
        const { findingId, testCaseId } = await insertFinding(prisma(), {
          sessionId,
          patientId,
          examinationId: oldest,
          ordinal: 1,
          payload: { field: 'synthetic' },
          isPrimary: run.isPrimary,
          failureClass: run.failureClass,
        });
        const finding = await prisma().finding.update({
          where: { id: findingId },
          data: {
            justification: stored.justification,
            deterministicObservation: stored.observation,
          },
          select: { justification: true, deterministicObservation: true, resultId: true },
        });
        expect(finding.justification).toBe(stored.justification);
        expect(finding.deterministicObservation).toBe(stored.observation);
        const result = await prisma().executionResult.create({
          data: {
            sessionId,
            patientId,
            examinationId: oldest,
            kind: 'BASELINE',
            status: 500,
            body: stored.body,
            bodyTruncated: flags.body,
            headers: { 'content-type': 'application/json; charset=utf-8' },
            latencyMs: 1,
            flatline: true,
            stackTrace: stored.stack,
            executorKind: 'DEMO_LAB',
            executionMode: 'DIRECT_SERVICE_INVOCATION',
            matchedVulnerabilityId: null,
            treatmentState: 'VULNERABLE',
            treatmentVersion: 0,
            resetEpoch: 0,
          },
          select: { id: true, body: true, bodyTruncated: true, stackTrace: true },
        });
        expect(result.body).toBe(stored.body);
        expect(result.bodyTruncated).toBe(flags.body);
        expect(result.stackTrace).toBe(stored.stack);

        // 2. The Autopsy report built from the stored values stays within 16 KB.
        const seed = SEEDS[run.seedIndex]!;
        const report = deterministicAutopsy({
          finding: {
            failureClass: run.failureClass,
            ruleId: 'C1',
            severity: 'HIGH',
            confidence: 'HIGH',
            justification: stored.justification,
            expected: { kind: 'NO_SERVER_ERROR' },
            actualStatus: 500,
            deterministicObservation: stored.observation,
            isPrimary: run.isPrimary,
          },
          category: 'NULL_VALUE',
          flatline: true,
          stackTrace: stored.stack,
          seed,
          sourceContext: {
            fileName: 'synthetic.ts',
            language: 'typescript',
            before: run.source.before,
            after: run.source.after,
          },
          fallbackReason: 'NOT_CONFIGURED',
        });
        expect(bytes(JSON.stringify(report))).toBeLessThanOrEqual(AUTOPSY_MAX_BYTES);
        expect(bytes(report.probableRootCause)).toBeLessThanOrEqual(
          AUTOPSY_FIELD_MAX.probableRootCause,
        );
        for (const line of report.evidence) {
          expect(bytes(line)).toBeLessThanOrEqual(AUTOPSY_FIELD_MAX.evidence);
        }
        expect(bytes(report.interpretation)).toBeLessThanOrEqual(AUTOPSY_FIELD_MAX.interpretation);
        expect(bytes(report.remediation)).toBeLessThanOrEqual(AUTOPSY_FIELD_MAX.remediation);
        expect(bytes(report.codeExample!.before)).toBeLessThanOrEqual(AUTOPSY_FIELD_MAX.code);
        expect(bytes(report.codeExample!.after)).toBeLessThanOrEqual(AUTOPSY_FIELD_MAX.code);
        expect(bytes(report.forensicCommentary)).toBeLessThanOrEqual(
          AUTOPSY_FIELD_MAX.forensicCommentary,
        );
        await prisma().autopsyReport.create({
          data: autopsyReportData(sessionId, findingId, report),
        });
        const storedReport = await prisma().autopsyReport.findUniqueOrThrow({
          where: { findingId },
        });
        expect(AutopsyReport.parse(storedReport.report)).toEqual(report);

        const [attempt] = await prisma().$queryRaw<{ id: string }[]>`
          INSERT INTO verification_attempt (session_id, patient_id, finding_id, result, assertions,
            before_result_id, replay_result_id, baseline_result_id, execution_modes,
            treatment_state, treatment_version, reset_epoch)
          VALUES (${sessionId}::uuid, ${patientId}::uuid, ${findingId}::uuid, 'FAIL'::verify_result,
            '[]'::jsonb, ${finding.resultId}::uuid, gen_random_uuid(), gen_random_uuid(),
            '{}'::jsonb, 'VULNERABLE'::treatment_kind, 0, 0)
          RETURNING id::text AS id`;
        await prisma().$executeRaw`
          INSERT INTO execution_result (session_id, patient_id, verification_id, kind, status, body,
            body_truncated, headers, latency_ms, flatline, executor_kind, execution_mode,
            treatment_state, treatment_version, reset_epoch)
          VALUES (${sessionId}::uuid, ${patientId}::uuid, ${attempt!.id}::uuid,
            'VERIFY_REPLAY'::exec_kind, 500, '{}', false, '{}'::jsonb, 1, true, 'DEMO_LAB',
            'DIRECT_SERVICE_INVOCATION'::exec_mode, 'VULNERABLE'::treatment_kind, 0, 0)`;

        // 3. Retention: each finished Examination is followed by a prune.
        const prunes: number[] = [await retention.prune(sessionId, patientId, oldest)];
        for (let i = 1; i < n; i += 1) {
          const id = await newExamination(sessionId, patientId, (n - i) * 60);
          ids.push(id);
          prunes.push(await retention.prune(sessionId, patientId, id));
        }

        // One deletion per Examination beyond the tenth, oldest first.
        expect(prunes).toEqual(ids.map((_, i) => (i >= RETAINED ? 1 : 0)));
        const kept = await prisma().examination.findMany({
          where: { patientId },
          select: { id: true },
        });
        expect(kept.map((e) => e.id).sort()).toEqual(ids.slice(-RETAINED).sort());
        const patient = await prisma().patient.findUniqueOrThrow({ where: { id: patientId } });
        expect(patient.deletedHistoryCount).toBe(Math.max(0, n - RETAINED));
        for (const other of patients.slice(1)) {
          const row = await prisma().patient.findUniqueOrThrow({ where: { id: other.id } });
          expect(row.deletedHistoryCount).toBe(0);
        }

        // The oldest Examination's children exist exactly while it is retained.
        const retained = n <= RETAINED;
        if (!retained) counters.pruned += 1;
        const expected = retained ? 1 : 0;
        expect(await prisma().testCase.count({ where: { id: testCaseId } })).toBe(expected);
        expect(await prisma().finding.count({ where: { id: findingId } })).toBe(expected);
        expect(await prisma().autopsyReport.count({ where: { findingId } })).toBe(expected);
        expect(await prisma().verificationAttempt.count({ where: { id: attempt!.id } })).toBe(
          expected,
        );
        expect(
          await prisma().executionResult.count({
            where: {
              OR: [
                { examinationId: oldest },
                { testCaseId },
                { verificationId: attempt!.id },
                { id: result.id },
              ],
            },
          }),
        ).toBe(retained ? 3 : 0);
      }),
      {
        numRuns: 100,
        // Regression: a source context of quotes and control characters made the rule-based
        // report exceed 16 KB once JSON-escaped, and deterministicAutopsy threw.
        examples: [
          [
            {
              texts: { body: '', stack: 'x', justification: '', observation: '' },
              source: { before: '"'.repeat(4000), after: '\u0001'.repeat(4000) },
              failureClass: 'UNEXPECTED_CRASH',
              isPrimary: true,
              seedIndex: 0,
              examinations: 1,
            },
          ],
        ],
      },
    );

    // Both sides of every limit, a cut inside a multi-byte character, and pruning happened.
    for (const field of Object.keys(LIMITS) as Field[]) {
      expect([field, counters.cut[field] > 0, counters.kept[field] > 0]).toEqual([
        field,
        true,
        true,
      ]);
    }
    expect(counters.backedOff).toBeGreaterThan(0);
    expect(counters.pruned).toBeGreaterThan(0);
  }, 180_000);
});
