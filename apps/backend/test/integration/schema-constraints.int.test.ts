// Migration 0001_init: key constraints of design 5.2 and the raw SQL of design 5.3,
// checked against a fresh PostgreSQL 16 database migrated with `prisma migrate deploy`.
// Requirements 5.10, 5.11, 7.13, 20.3, 20.4.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { PrismaClient } from '../../src/generated/prisma/client';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';

/** Lower-case hex SHA-256 of a random 32-byte token, as the Session_Service stores it. */
function tokenHash(): string {
  return createHash('sha256').update(randomBytes(32).toString('base64url')).digest('hex');
}

/** Rejects with a Postgres error carrying `code` (for example 23505 unique, 23514 check). */
async function expectPgError(promise: Promise<unknown>, code: string): Promise<void> {
  const error: unknown = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeDefined();
  const text = error instanceof Error ? `${error.message} ${JSON.stringify(error)}` : String(error);
  // Prisma maps unique violations to P2002; raw queries surface the SQLSTATE.
  const codes = code === '23505' ? ['23505', 'P2002'] : [code];
  expect(codes.some((c) => text.includes(c))).toBe(true);
}

async function createSession(prisma: PrismaClient, hash = tokenHash()): Promise<string> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    INSERT INTO "session" ("token_hash", "expires_at")
    VALUES (${hash}, now() + interval '7 days')
    RETURNING "id"`;
  const id = rows[0]?.id;
  if (!id) throw new Error('session insert returned no row');
  return id;
}

async function createPatient(prisma: PrismaClient, sessionId: string): Promise<string> {
  const patient = await prisma.patient.create({
    data: {
      sessionId,
      seedKey: 'LEDGER_TRANSFER',
      seedVersion: 1,
      label: 'Ledger/Transfer',
      method: 'POST',
      route: '/ledger/transfer',
      framework: 'NestJS',
      baselinePayload: { amount: 10 },
      expectedBaseline: { status: 201 },
      sourceContext: { fileName: 'transfer.service.ts', before: '', after: '' },
      treatment: { create: { sessionId } },
    },
  });
  return patient.id;
}

function examinationData(
  sessionId: string,
  patientId: string,
  status: 'RUNNING' | 'COMPLETED',
  clientRequestId: string = randomUUID(),
) {
  return {
    sessionId,
    patientId,
    clientRequestId,
    status,
    resetEpoch: 0,
    treatmentVersionAtStart: 0,
  };
}

describeWithDatabase('migration 0001_init constraints', () => {
  const db = useTestDatabase();

  it('generates ids and timestamps in the database', async () => {
    const { prisma } = db();
    const sessionId = await createSession(prisma);
    const rows = await prisma.$queryRaw<{ ok: boolean }[]>`
      SELECT created_at <= now() AND expires_at > now() AS ok FROM "session" WHERE id = ${sessionId}::uuid`;
    expect(rows[0]?.ok).toBe(true);
  });

  it('enforces a unique token_hash of exactly 64 lower-case hex characters', async () => {
    const { prisma } = db();
    const hash = tokenHash();
    await createSession(prisma, hash);
    await expectPgError(createSession(prisma, hash), '23505');
    await expectPgError(createSession(prisma, `A${hash.slice(1)}`), '23514');
    await expectPgError(createSession(prisma, hash.slice(0, 63)), '23514');
    await expectPgError(createSession(prisma, `${hash.slice(0, 63)}g`), '23514');
    const columns = await prisma.$queryRaw<{ data_type: string; len: number }[]>`
      SELECT data_type, character_maximum_length AS len FROM information_schema.columns
      WHERE table_name = 'session' AND column_name = 'token_hash'`;
    expect(columns[0]).toEqual({ data_type: 'character', len: 64 });
  });

  it('rejects a second Examination with the same (session_id, client_request_id)', async () => {
    const { prisma } = db();
    const sessionId = await createSession(prisma);
    const patientId = await createPatient(prisma, sessionId);
    const clientRequestId = randomUUID();
    await prisma.examination.create({
      data: examinationData(sessionId, patientId, 'COMPLETED', clientRequestId),
    });
    await expectPgError(
      prisma.examination.create({
        data: examinationData(sessionId, patientId, 'COMPLETED', clientRequestId),
      }),
      '23505',
    );
    // The same clientRequestId in another Session is a different request.
    const otherSession = await createSession(prisma);
    const otherPatient = await createPatient(prisma, otherSession);
    await expect(
      prisma.examination.create({
        data: examinationData(otherSession, otherPatient, 'COMPLETED', clientRequestId),
      }),
    ).resolves.toBeDefined();
  });

  it('allows one RUNNING Examination per Patient (partial unique index)', async () => {
    const { prisma } = db();
    const sessionId = await createSession(prisma);
    const patientId = await createPatient(prisma, sessionId);
    const running = await prisma.examination.create({
      data: examinationData(sessionId, patientId, 'RUNNING'),
    });
    await expectPgError(
      prisma.examination.create({ data: examinationData(sessionId, patientId, 'RUNNING') }),
      '23505',
    );
    // Terminal Examinations do not collide with each other or with the running one.
    await prisma.examination.create({ data: examinationData(sessionId, patientId, 'COMPLETED') });
    await prisma.examination.create({ data: examinationData(sessionId, patientId, 'COMPLETED') });
    // Once the running one finishes, a new one may start.
    await prisma.examination.update({ where: { id: running.id }, data: { status: 'INTERRUPTED' } });
    await expect(
      prisma.examination.create({ data: examinationData(sessionId, patientId, 'RUNNING') }),
    ).resolves.toBeDefined();

    const indexes = await prisma.$queryRaw<{ indexdef: string }[]>`
      SELECT indexdef FROM pg_indexes WHERE indexname = 'examination_one_running_per_patient'`;
    expect(indexes[0]?.indexdef).toMatch(/UNIQUE INDEX .* WHERE \(status = 'RUNNING'/);
  });

  it('keeps one Demo_Lab Patient per (session, seed key) and requires kind to match the seed key', async () => {
    const { prisma } = db();
    const sessionId = await createSession(prisma);
    await createPatient(prisma, sessionId);
    await expectPgError(createPatient(prisma, sessionId), '23505');
    await expectPgError(
      prisma.$executeRaw`
        INSERT INTO "patient" (session_id, seed_key, kind, label, method, route, framework,
          baseline_payload, expected_baseline, source_context)
        VALUES (${sessionId}::uuid, NULL, 'DEMO_LAB', 'x', 'POST', '/x', 'NestJS', '{}', '{}', '{}')`,
      '23514',
    );
    await expectPgError(
      prisma.$executeRaw`
        INSERT INTO "patient" (session_id, seed_key, kind, label, method, route, framework,
          baseline_payload, expected_baseline, source_context)
        VALUES (${sessionId}::uuid, 'AUTH_LOGIN', 'EXTERNAL', 'x', 'POST', '/x', 'NestJS', '{}', '{}', '{}')`,
      '23514',
    );
  });

  it('rejects negative Gemini counters', async () => {
    const { prisma } = db();
    await expectPgError(
      prisma.geminiQuota.create({
        data: { dayKey: '2026-11-19', dayCount: -1, minuteKey: '2026-11-19T10:00', minuteCount: 0 },
      }),
      '23514',
    );
    await expectPgError(
      prisma.geminiQuota.create({
        data: { dayKey: '2026-11-20', dayCount: 0, minuteKey: '2026-11-20T10:00', minuteCount: -1 },
      }),
      '23514',
    );
  });

  it('seeds the maintenance_state cleanup row', async () => {
    const { prisma } = db();
    const row = await prisma.maintenanceState.findUnique({ where: { key: 'cleanup' } });
    expect(row).not.toBeNull();
  });

  it('cascades a Session delete to every Session-owned row', async () => {
    const { prisma } = db();
    const sessionId = await createSession(prisma);
    const patientId = await createPatient(prisma, sessionId);
    await prisma.examination.create({ data: examinationData(sessionId, patientId, 'COMPLETED') });
    await prisma.session.delete({ where: { id: sessionId } });
    const counts = await prisma.$queryRaw<
      { patients: bigint; treatments: bigint; exams: bigint }[]
    >`
      SELECT (SELECT count(*) FROM patient WHERE session_id = ${sessionId}::uuid) AS patients,
             (SELECT count(*) FROM treatment_state WHERE session_id = ${sessionId}::uuid) AS treatments,
             (SELECT count(*) FROM examination WHERE session_id = ${sessionId}::uuid) AS exams`;
    expect(counts[0]).toEqual({ patients: 0n, treatments: 0n, exams: 0n });

    // Every session_id foreign key is ON DELETE CASCADE (Req 20.4).
    const fks = await prisma.$queryRaw<{ table_name: string; delete_rule: string }[]>`
      SELECT kcu.table_name, rc.delete_rule
      FROM information_schema.referential_constraints rc
      JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = rc.constraint_name
      WHERE kcu.column_name = 'session_id'
      ORDER BY kcu.table_name`;
    expect(fks.map((f) => f.table_name)).toEqual([
      'autopsy_report',
      'examination',
      'execution_result',
      'finding',
      'patient',
      'reset_event',
      'test_case',
      'treatment_state',
      'verification_attempt',
    ]);
    expect(fks.every((f) => f.delete_rule === 'CASCADE')).toBe(true);
  });
});
