// DemoLabExecutor against PostgreSQL 16 (task 2.3; design 3.5.1, 3.5.2; Req 11.3, 12.5,
// 12.9, 12.10, 37.1, 37.2). Treatment_State is changed in the database between calls.
import { ExecutionResult, generateSessionToken, SessionView } from '@sanitarium/contracts';
import request from 'supertest';
import { DemoLabExecutor, TreatmentStateNotFoundError } from '../../src/demo-lab/demo-lab.executor';
import { SeedRegistry } from '../../src/demo-lab/seed-registry';
import { ExecutionResultDraft } from '../../src/execution/executor.port';
import { PrismaService } from '../../src/prisma/prisma.service';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const signal = new AbortController().signal;

describeWithDatabase('DemoLabExecutor', () => {
  const db = useTestDatabase();
  let testApp: TestApp;
  let executor: DemoLabExecutor;
  let seeds: SeedRegistry;

  beforeAll(async () => {
    testApp = await createTestApp({ overrides: [{ token: PrismaService, useValue: db().prisma }] });
    executor = testApp.moduleRef.get(DemoLabExecutor, { strict: false });
    seeds = testApp.moduleRef.get(SeedRegistry, { strict: false });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  async function newSession(): Promise<SessionView> {
    const res = await request(testApp.server)
      .post('/sessions')
      .set('X-Session-Token', generateSessionToken())
      .send({});
    expect(res.status).toBe(201);
    return SessionView.parse(res.body);
  }

  it('reads Treatment_State on every call, so a state change changes the next result', async () => {
    const view = await newSession();
    const patient = view.patients.find((p) => p.seedKey === 'LEDGER_TRANSFER')!;
    const ref = { id: patient.id, seedKey: patient.seedKey };
    const payload = seeds.get('LEDGER_TRANSFER').primaryVulnerability.triggerPayload;
    const run = () =>
      executor.execute(
        { sessionId: view.sessionId, patient: ref, kind: 'ADVERSARIAL', payload },
        { signal },
      );

    const before = await run();
    expect(before.status).toBe(500);
    expect(before.flatline).toBe(true);
    expect(before.stackTrace).toContain('(got -500)');
    expect(JSON.parse(before.body)).toEqual({
      error: 'INTERNAL_ERROR',
      message: 'Unhandled exception in TransferService.transfer',
    });
    expect(before.meta).toEqual({
      executorKind: 'DEMO_LAB',
      executionMode: 'DIRECT_SERVICE_INVOCATION',
      matchedVulnerabilityId: 'LEDGER-NEGATIVE-AMOUNT',
      treatmentState: 'VULNERABLE',
      treatmentVersion: 0,
      resetEpoch: 0,
    });
    expect(ExecutionResultDraft.safeParse(before).success).toBe(true);

    await db().prisma.treatmentState.update({
      where: { patientId: patient.id },
      data: { state: 'TREATED', version: 1, treatmentId: 'TRT-LEDGER-POSITIVE-AMOUNT' },
    });
    const after = await run();
    expect(after.status).toBe(400);
    expect(after.flatline).toBe(false);
    expect(after.stackTrace).toBeNull();
    expect(after.meta).toMatchObject({ treatmentState: 'TREATED', treatmentVersion: 1 });
  });

  it('returns the baseline result with JSON headers and a parseable full ExecutionResult', async () => {
    const view = await newSession();
    for (const patient of view.patients) {
      const draft = await executor.execute(
        {
          sessionId: view.sessionId,
          patient: { id: patient.id, seedKey: patient.seedKey },
          kind: 'BASELINE',
          payload: seeds.get(patient.seedKey).baselinePayload,
        },
        { signal },
      );
      expect(draft.status).toBe(seeds.get(patient.seedKey).expectedBaseline.status);
      expect(draft.headers).toEqual({ 'content-type': 'application/json; charset=utf-8' });
      expect(draft.kind).toBe('BASELINE');
      const full = ExecutionResult.safeParse({
        ...draft,
        id: '00000000-0000-4000-8000-000000000001',
        examinationId: null,
        testCaseId: null,
        createdAt: new Date().toISOString(),
      });
      expect(full.error?.issues).toBeUndefined();
    }
  });

  it('refuses a Patient of another Session (scoped read)', async () => {
    const a = await newSession();
    const b = await newSession();
    const foreign = b.patients[0]!;
    await expect(
      executor.execute(
        {
          sessionId: a.sessionId,
          patient: { id: foreign.id, seedKey: foreign.seedKey },
          kind: 'ADVERSARIAL',
          payload: {},
        },
        { signal },
      ),
    ).rejects.toBeInstanceOf(TreatmentStateNotFoundError);
  });

  it('does not run after its signal is aborted', async () => {
    const view = await newSession();
    const patient = view.patients[0]!;
    const controller = new AbortController();
    controller.abort();
    await expect(
      executor.execute(
        {
          sessionId: view.sessionId,
          patient: { id: patient.id, seedKey: patient.seedKey },
          kind: 'ADVERSARIAL',
          payload: {},
        },
        { signal: controller.signal },
      ),
    ).rejects.toBeDefined();
  });
});
