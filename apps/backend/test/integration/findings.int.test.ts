// Autopsy and finding endpoints against PostgreSQL 16 (task 2.21; design 3.7.7, 4.1 rows 12
// and 13; Req 14.4, 15.2 to 15.5, 15.9, 15.12, 20.5). Every response is parsed with its
// strict contracts schema.
import { randomBytes, randomUUID } from 'node:crypto';
import {
  AutopsyView,
  ErrorEnvelope,
  ExaminationView,
  FindingDetailView,
  PatientDetail,
  SessionView,
} from '@sanitarium/contracts';
import request from 'supertest';
import { PrismaService } from '../../src/prisma/prisma.service';
import { FakeGeminiGateway } from '../helpers/fake-gemini-gateway';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const HEADER = 'X-Session-Token';

describeWithDatabase('Autopsy and finding endpoints (task 2.21)', () => {
  const db = useTestDatabase();
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await createTestApp({ overrides: [{ token: PrismaService, useValue: db().prisma }] });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  /** A new Session that ran one Examination of the Ledger/Transfer Patient. */
  async function examinedLedger(): Promise<{
    token: string;
    patientId: string;
    exam: ExaminationView;
  }> {
    const token = randomBytes(32).toString('base64url');
    const created = await request(testApp.server).post('/sessions').set(HEADER, token).send({});
    const patientId = SessionView.parse(created.body).patients.find(
      (p) => p.seedKey === 'LEDGER_TRANSFER',
    )!.id;
    const res = await request(testApp.server)
      .post('/examinations')
      .set(HEADER, token)
      .send({ patientId, clientRequestId: randomUUID() });
    expect(res.status).toBe(200);
    return { token, patientId, exam: ExaminationView.parse(res.body) };
  }

  const autopsy = (token: string, id: string, body: object = {}) =>
    request(testApp.server).post(`/findings/${id}/autopsy`).set(HEADER, token).send(body);
  const getFinding = (token: string, id: string) =>
    request(testApp.server).get(`/findings/${id}`).set(HEADER, token);
  const errorCode = (res: request.Response): string => ErrorEnvelope.parse(res.body).error.code;

  it('stores one deterministic report for the primary finding with the exact source patch', async () => {
    const { token, patientId, exam } = await examinedLedger();
    const primary = exam.findings.find((f) => f.isPrimary)!;
    expect(primary.failureClass).toBe('UNEXPECTED_CRASH');
    const detail = PatientDetail.parse(
      (await request(testApp.server).get(`/patients/${patientId}`).set(HEADER, token)).body,
    );

    const first = await autopsy(token, primary.id);
    expect(first.status).toBe(200);
    const view = AutopsyView.parse(first.body);
    expect(view.findingId).toBe(primary.id);
    expect(view.report).toMatchObject({
      source: 'DETERMINISTIC_FALLBACK',
      fallbackReason: 'NOT_CONFIGURED',
      severity: primary.severity,
      confidence: primary.confidence,
      codeExample: {
        before: detail.sourceContext.before,
        after: detail.sourceContext.after,
        isExactPatch: true,
      },
    });
    expect(view.report.forensicCommentary).toContain('Unhandled server error observed');

    // A repeat returns the stored report; still one row.
    const again = AutopsyView.parse((await autopsy(token, primary.id)).body);
    expect(again).toEqual(view);
    expect(await db().prisma.autopsyReport.count({ where: { findingId: primary.id } })).toBe(1);

    // GET /findings/:id carries the report; observation and AI interpretation stay separate.
    const res = await getFinding(token, primary.id);
    expect(res.status).toBe(200);
    const finding = FindingDetailView.parse(res.body);
    expect(finding.autopsy).toEqual(view);
    expect(finding.deterministicObservation).toBe(primary.deterministicObservation);
    expect(finding.aiInterpretation).toBeUndefined();
    expect(finding.beforeReset).toBe(false);
    expect(finding.verifications).toEqual([]);
  });

  it('gives non-primary findings a framework suggestion and serves concurrent requests one report', async () => {
    const { token, exam } = await examinedLedger();
    const leak = exam.findings.find((f) => f.failureClass === 'POTENTIAL_SECURITY_ISSUE')!;
    expect(leak.isPrimary).toBe(false);
    const [a, b] = await Promise.all([autopsy(token, leak.id), autopsy(token, leak.id)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const view = AutopsyView.parse(a.body);
    expect(AutopsyView.parse(b.body)).toEqual(view);
    expect(view.report.codeExample?.isExactPatch).toBe(false);
    expect(view.report.probableRootCause).toContain('potential');
    expect(await db().prisma.autopsyReport.count({ where: { findingId: leak.id } })).toBe(1);
  });

  it('rejects a VALID_REJECTION finding with 400 NOT_APPLICABLE and stores nothing', async () => {
    const { token, exam } = await examinedLedger();
    const valid = exam.findings.find((f) => f.failureClass === 'VALID_REJECTION')!;
    const res = await autopsy(token, valid.id);
    expect([res.status, errorCode(res)]).toEqual([400, 'NOT_APPLICABLE']);
    expect(await db().prisma.autopsyReport.count({ where: { findingId: valid.id } })).toBe(0);
    expect(
      FindingDetailView.parse((await getFinding(token, valid.id)).body).autopsy,
    ).toBeUndefined();
  });

  it('rejects unknown fields, URLs, bad ids and unknown findings', async () => {
    const { token, exam } = await examinedLedger();
    const id = exam.findings.find((f) => f.isPrimary)!.id;
    const cases: [request.Test, number, string][] = [
      [autopsy(token, id, { force: true }), 400, 'UNKNOWN_FIELD'],
      [autopsy(token, id, { url: 'https://example.test' }), 400, 'EXTERNAL_NOT_AVAILABLE'],
      [autopsy(token, 'not-a-uuid'), 400, 'VALIDATION_FAILED'],
      [getFinding(token, 'not-a-uuid'), 400, 'VALIDATION_FAILED'],
      [autopsy(token, randomUUID()), 404, 'NOT_FOUND'],
      [getFinding(token, randomUUID()), 404, 'NOT_FOUND'],
      [request(testApp.server).get(`/findings/${id}`), 401, 'SESSION_REQUIRED'],
    ];
    for (const [call, status, code] of cases) {
      const res = await call;
      expect([res.status, errorCode(res)]).toEqual([status, code]);
    }
    expect(await db().prisma.autopsyReport.count({ where: { findingId: id } })).toBe(0);
  });
});

describeWithDatabase('Autopsy via the Gemini gateway double (task 4.9)', () => {
  const db = useTestDatabase();
  // Test generation gets a provider error (rule-based tests, so the primary crash is
  // recorded); every Autopsy call gets the default step, valid output.
  const gateway = new FakeGeminiGateway([], { kind: 'valid' });
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await createTestApp({
      geminiGateway: gateway,
      overrides: [{ token: PrismaService, useValue: db().prisma }],
    });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('stores an AI_GENERATED report once and answers a repeat without a Gemini call', async () => {
    const token = randomBytes(32).toString('base64url');
    const created = await request(testApp.server).post('/sessions').set(HEADER, token).send({});
    const patientId = SessionView.parse(created.body).patients.find(
      (p) => p.seedKey === 'LEDGER_TRANSFER',
    )!.id;
    gateway.enqueue({ kind: 'provider_error' });
    const exam = ExaminationView.parse(
      (
        await request(testApp.server)
          .post('/examinations')
          .set(HEADER, token)
          .send({ patientId, clientRequestId: randomUUID() })
      ).body,
    );
    const primary = exam.findings.find((f) => f.isPrimary)!;
    const callsBefore = gateway.calls.length;

    const first = await request(testApp.server)
      .post(`/findings/${primary.id}/autopsy`)
      .set(HEADER, token)
      .send({});
    expect(first.status).toBe(200);
    const view = AutopsyView.parse(first.body);
    expect(view.report).toMatchObject({
      source: 'AI_GENERATED',
      fallbackReason: null,
      severity: primary.severity,
      codeExample: { isExactPatch: true },
    });
    expect(gateway.calls.slice(callsBefore).map((c) => c.method)).toEqual(['generateAutopsy']);
    const row = await db().prisma.autopsyReport.findFirst({ where: { findingId: primary.id } });
    expect([row?.source, row?.fallbackReason]).toEqual(['AI_GENERATED', null]);

    const again = await request(testApp.server)
      .post(`/findings/${primary.id}/autopsy`)
      .set(HEADER, token)
      .send({});
    expect(AutopsyView.parse(again.body)).toEqual(view);
    expect(gateway.calls.length).toBe(callsBefore + 1);
  });
});
