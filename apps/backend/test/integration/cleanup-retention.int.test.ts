// Last-activity throttle, opportunistic cleanup and Examination retention against
// PostgreSQL 16 (task 3.10; design 3.4, 5.4; Req 3.3 to 3.6, 4.1 to 4.7, 20.4, 25.5).
// Every expiry and schedule is set and checked with database time (`now() - interval`);
// no process clock is mocked. The cleanup failure is a real database error (a trigger).
import { randomUUID } from 'node:crypto';
import {
  ExaminationView,
  generateSessionToken,
  PatientDetail,
  SessionView,
} from '@sanitarium/contracts';
import type { Logger } from 'pino';
import request from 'supertest';
import { ExaminationRetentionService } from '../../src/examination/examination-retention.service';
import type { PrismaClient } from '../../src/generated/prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import {
  CLEANUP_FAILURE_BACKOFF_SECONDS,
  CleanupService,
  type CleanupOutcome,
} from '../../src/session/cleanup.service';
import { createTestConfig } from '../helpers/test-config';
import {
  createTestPrismaClient,
  describeWithDatabase,
  useTestDatabase,
} from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const HEADER = 'X-Session-Token';
const BATCH = 2;

const silentLogger = {
  info: () => undefined,
  warn: () => undefined,
} as unknown as Logger;

describeWithDatabase('Activity throttle, cleanup and retention (PostgreSQL)', () => {
  const db = useTestDatabase();
  const prisma = (): PrismaClient => db().prisma;
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await createTestApp({
      config: createTestConfig({ CLEANUP_BATCH: String(BATCH) }),
      overrides: [{ token: PrismaService, useValue: prisma() }],
    });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  const cleanup = (): CleanupService => testApp.app.get(CleanupService);

  async function newSession(): Promise<{ token: string; view: SessionView }> {
    const token = generateSessionToken();
    const res = await request(testApp.server).post('/sessions').set(HEADER, token).send({});
    expect(res.status).toBe(201);
    await cleanup().idle();
    return { token, view: SessionView.parse(res.body) };
  }

  async function runExamination(token: string, patientId: string): Promise<ExaminationView> {
    const res = await request(testApp.server)
      .post('/examinations')
      .set(HEADER, token)
      .send({ patientId, clientRequestId: randomUUID() });
    expect(res.status).toBe(200);
    const view = ExaminationView.parse(res.body);
    expect(view.status).toBe('COMPLETED');
    return view;
  }

  /** Makes the cleanup due now (database time) with no open claim. */
  async function makeCleanupDue(): Promise<void> {
    await prisma().$executeRaw`
      UPDATE maintenance_state SET next_run_at = now(), lease_until = now() WHERE key = 'cleanup'`;
  }

  async function schedule(): Promise<{ nextInSeconds: number; claimOpen: boolean }> {
    const [row] = await prisma().$queryRaw<{ next_in: number; claim_open: boolean }[]>`
      SELECT extract(epoch FROM next_run_at - now())::float8 AS next_in,
             lease_until > now() AS claim_open
      FROM maintenance_state WHERE key = 'cleanup'`;
    if (row === undefined) throw new Error('cleanup row missing');
    return { nextInSeconds: row.next_in, claimOpen: row.claim_open };
  }

  async function expire(sessionId: string, interval: string): Promise<void> {
    await prisma().$executeRawUnsafe(
      `UPDATE session SET expires_at = now() - interval '${interval}' WHERE id = $1::uuid`,
      sessionId,
    );
  }

  async function dependentRows(sessionId: string): Promise<number> {
    const [row] = await prisma().$queryRaw<{ n: number }[]>`
      SELECT ((SELECT count(*) FROM patient WHERE session_id = ${sessionId}::uuid)
            + (SELECT count(*) FROM treatment_state WHERE session_id = ${sessionId}::uuid)
            + (SELECT count(*) FROM examination WHERE session_id = ${sessionId}::uuid)
            + (SELECT count(*) FROM test_case WHERE session_id = ${sessionId}::uuid)
            + (SELECT count(*) FROM execution_result WHERE session_id = ${sessionId}::uuid)
            + (SELECT count(*) FROM finding WHERE session_id = ${sessionId}::uuid))::int AS n`;
    return row?.n ?? -1;
  }

  async function sessionExists(id: string): Promise<boolean> {
    return (await prisma().session.count({ where: { id } })) === 1;
  }

  describe('last-activity throttle', () => {
    /** Ages the Session: activity `activityAgo` ago, expiry one hour from database now. */
    async function age(sessionId: string, activityAgo: string): Promise<void> {
      await prisma().$executeRawUnsafe(
        `UPDATE session SET last_activity_at = now() - interval '${activityAgo}',
                            expires_at = now() + interval '1 hour'
         WHERE id = $1::uuid`,
        sessionId,
      );
    }

    async function expiresInHours(sessionId: string): Promise<number> {
      const [row] = await prisma().$queryRaw<{ h: number }[]>`
        SELECT extract(epoch FROM expires_at - now())::float8 / 3600 AS h
        FROM session WHERE id = ${sessionId}::uuid`;
      return row?.h ?? -1;
    }

    it('meaningful endpoints extend expiry to now + 24 h; reads and resume do not', async () => {
      const { token, view } = await newSession();
      const id = view.sessionId;
      const patient = view.patients[1]!; // Ledger/Transfer
      const exam = await runExamination(token, patient.id);
      const primary = exam.findings.find((f) => f.isPrimary)!;
      const server = testApp.server;

      const meaningful: [string, () => request.Test][] = [
        [
          'admit',
          () => request(server).post(`/patients/${patient.id}/admit`).set(HEADER, token).send({}),
        ],
        [
          'examination',
          () =>
            request(server)
              .post('/examinations')
              .set(HEADER, token)
              .send({ patientId: patient.id, clientRequestId: randomUUID() }),
        ],
        [
          'autopsy',
          () => request(server).post(`/findings/${primary.id}/autopsy`).set(HEADER, token).send({}),
        ],
        [
          'treatment',
          () =>
            request(server).post(`/patients/${patient.id}/treatment`).set(HEADER, token).send({}),
        ],
        [
          'verify',
          () =>
            request(server).post(`/findings/${primary.id}/verify-cure`).set(HEADER, token).send({}),
        ],
        [
          'reset',
          () => request(server).post(`/patients/${patient.id}/reset`).set(HEADER, token).send({}),
        ],
      ];
      for (const [name, call] of meaningful) {
        await age(id, '10 minutes');
        const res = await call();
        expect([name, res.status]).toEqual([name, 200]);
        expect([name, await expiresInHours(id)]).toEqual([name, expect.closeTo(24, 1)]);
      }

      const reads: [string, () => request.Test][] = [
        ['session', () => request(server).get('/session').set(HEADER, token)],
        ['resume', () => request(server).post('/sessions').set(HEADER, token).send({})],
        ['patients', () => request(server).get('/patients').set(HEADER, token)],
        ['patient', () => request(server).get(`/patients/${patient.id}`).set(HEADER, token)],
        ['exam', () => request(server).get(`/examinations/${exam.id}`).set(HEADER, token)],
        [
          'list',
          () => request(server).get(`/patients/${patient.id}/examinations`).set(HEADER, token),
        ],
        ['finding', () => request(server).get(`/findings/${primary.id}`).set(HEADER, token)],
        ['health', () => request(server).get('/health/live')],
      ];
      for (const [name, call] of reads) {
        await age(id, '10 minutes');
        const res = await call();
        expect([name, res.status]).toEqual([name, 200]);
        expect([name, await expiresInHours(id)]).toEqual([name, expect.closeTo(1, 1)]);
      }
    });

    it('writes at most once per throttle interval', async () => {
      const { token, view } = await newSession();
      const admit = () =>
        request(testApp.server)
          .post(`/patients/${view.patients[0]!.id}/admit`)
          .set(HEADER, token)
          .send({});

      // Activity 1 minute ago (inside the 5 minute throttle): no write.
      await age(view.sessionId, '1 minute');
      expect((await admit()).status).toBe(200);
      expect(await expiresInHours(view.sessionId)).toBeCloseTo(1, 1);

      // Activity 6 minutes ago: one write, then the next call is throttled again.
      await age(view.sessionId, '6 minutes');
      expect((await admit()).status).toBe(200);
      expect(await expiresInHours(view.sessionId)).toBeCloseTo(24, 1);
      await prisma().$executeRaw`
        UPDATE session SET expires_at = now() + interval '1 hour'
        WHERE id = ${view.sessionId}::uuid`;
      expect((await admit()).status).toBe(200);
      expect(await expiresInHours(view.sessionId)).toBeCloseTo(1, 1);
    });
  });

  describe('CleanupService', () => {
    beforeEach(async () => {
      // Sessions of earlier tests stay active; only rows this test expires are candidates.
      await prisma().$executeRaw`DELETE FROM session WHERE expires_at <= now()`;
      await prisma().$executeRaw`DELETE FROM lease`;
      await prisma().$executeRaw`DELETE FROM gemini_quota`;
    });

    afterEach(async () => {
      await prisma().$executeRawUnsafe('DROP TRIGGER IF EXISTS cleanup_fault ON session');
      await prisma().$executeRaw`
        UPDATE maintenance_state SET next_run_at = now() + interval '1 day', lease_until = now()
        WHERE key = 'cleanup'`;
    });

    it('deletes expired Sessions in batches with their dependents and keeps active ones', async () => {
      const history = await newSession();
      // An Examination gives the expired Session rows in every dependent table.
      await runExamination(history.token, history.view.patients[0]!.id);
      const withHistory = history.view.sessionId;
      expect(await dependentRows(withHistory)).toBeGreaterThan(6);
      const expired = [withHistory];
      for (let i = 0; i < 4; i += 1) expired.push((await newSession()).view.sessionId);
      const active = await newSession();

      for (const id of expired) await expire(id, '1 hour');
      // Expired just now (database time) still counts as expired: expires_at <= now().
      await prisma()
        .$executeRaw`UPDATE session SET expires_at = now() WHERE id = ${expired[4]!}::uuid`;

      const runs: CleanupOutcome[] = [];
      for (let i = 0; i < 4; i += 1) {
        await makeCleanupDue();
        runs.push(await cleanup().runOnce());
      }
      expect(runs.map((r) => (r.status === 'done' ? r.sessions : r.status))).toEqual([
        BATCH,
        BATCH,
        1,
        0,
      ]);
      for (const id of expired) expect(await sessionExists(id)).toBe(false);
      expect(await dependentRows(withHistory)).toBe(0);
      expect(await sessionExists(active.view.sessionId)).toBe(true);
      expect(await dependentRows(active.view.sessionId)).toBe(6);

      // Success schedules the next run CLEANUP_INTERVAL_MS after database now, claim ended.
      const next = await schedule();
      expect(next.claimOpen).toBe(false);
      expect(next.nextInSeconds).toBeGreaterThan(testApp.config.CLEANUP_INTERVAL_MS / 1000 - 10);
      expect(next.nextInSeconds).toBeLessThanOrEqual(testApp.config.CLEANUP_INTERVAL_MS / 1000);
    });

    it('never deletes a Session that is active by database time', async () => {
      const soon = await newSession();
      await prisma().$executeRaw`
        UPDATE session SET expires_at = now() + interval '2 seconds' WHERE id = ${soon.view.sessionId}::uuid`;
      await makeCleanupDue();
      const outcome = await cleanup().runOnce();
      expect(outcome).toMatchObject({ status: 'done', sessions: 0 });
      expect(await sessionExists(soon.view.sessionId)).toBe(true);
    });

    it('runs only when due and unclaimed', async () => {
      const victim = await newSession();
      await expire(victim.view.sessionId, '1 hour');

      await prisma().$executeRaw`
        UPDATE maintenance_state SET next_run_at = now() + interval '1 minute', lease_until = now()
        WHERE key = 'cleanup'`;
      expect(await cleanup().runOnce()).toEqual({ status: 'not_due' });

      // Due, but another run holds an unexpired claim.
      await prisma().$executeRaw`
        UPDATE maintenance_state SET next_run_at = now(), lease_until = now() + interval '1 minute'
        WHERE key = 'cleanup'`;
      expect(await cleanup().runOnce()).toEqual({ status: 'not_due' });
      expect(await sessionExists(victim.view.sessionId)).toBe(true);

      // A claim that expired by database time (a crashed run) no longer blocks.
      await prisma().$executeRaw`
        UPDATE maintenance_state SET lease_until = now() - interval '1 second' WHERE key = 'cleanup'`;
      expect(await cleanup().runOnce()).toMatchObject({ status: 'done', sessions: 1 });
    });

    it('lets exactly one of many concurrent callers run', async () => {
      const other = createTestPrismaClient(db().database.url);
      try {
        const config = testApp.config;
        const services = [
          cleanup(),
          new CleanupService(other as unknown as PrismaService, config, silentLogger),
        ];
        await makeCleanupDue();
        const outcomes = await Promise.all(
          Array.from({ length: 8 }, (_, i) => services[i % 2]!.runOnce()),
        );
        expect(outcomes.filter((o) => o.status === 'done')).toHaveLength(1);
        expect(outcomes.filter((o) => o.status === 'not_due')).toHaveLength(7);
      } finally {
        await other.$disconnect();
      }
    });

    it('removes old leases and old gemini_quota rows only', async () => {
      await prisma().$executeRaw`
        INSERT INTO lease (kind, owner_token, expires_at) VALUES
          ('EXAMINATION'::lease_kind, ${'a'.repeat(32)}, now() - interval '2 hours'),
          ('JOB'::lease_kind, ${'b'.repeat(32)}, now() - interval '1 minute'),
          ('JOB'::lease_kind, ${'c'.repeat(32)}, now() + interval '1 minute')`;
      await prisma().$executeRaw`
        INSERT INTO gemini_quota (day_key, day_count, minute_key, minute_count)
        SELECT to_char((now() AT TIME ZONE 'America/Los_Angeles')::date - d, 'YYYY-MM-DD'),
               1, 'm' || d, 1
        FROM unnest(ARRAY[10, 4, 1, 0]) AS d`;

      await makeCleanupDue();
      expect(await cleanup().runOnce()).toMatchObject({ status: 'done', leases: 1, geminiRows: 2 });
      const leases = await prisma().$queryRaw<{ owner_token: string }[]>`
        SELECT owner_token FROM lease ORDER BY owner_token`;
      expect(leases.map((l) => l.owner_token[0])).toEqual(['b', 'c']);
      const quota = await prisma().$queryRaw<{ minute_key: string }[]>`
        SELECT minute_key FROM gemini_quota ORDER BY minute_key`;
      expect(quota.map((q) => q.minute_key)).toEqual(['m0', 'm1']);
    });

    it('backs off 5 minutes after a failed run, ends its claim and never throws', async () => {
      const victim = await newSession();
      await expire(victim.view.sessionId, '1 hour');
      await prisma().$executeRawUnsafe(`
        CREATE OR REPLACE FUNCTION cleanup_fault() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN RAISE EXCEPTION 'injected cleanup fault'; END $$`);
      await prisma().$executeRawUnsafe(`
        CREATE TRIGGER cleanup_fault BEFORE DELETE ON session
        FOR EACH ROW EXECUTE FUNCTION cleanup_fault()`);

      await makeCleanupDue();
      expect(() => cleanup().maybeRun()).not.toThrow();
      expect(await cleanup().idle()).toEqual({ status: 'failed' });
      expect(await sessionExists(victim.view.sessionId)).toBe(true);

      const after = await schedule();
      expect(after.claimOpen).toBe(false);
      expect(after.nextInSeconds).toBeGreaterThan(CLEANUP_FAILURE_BACKOFF_SECONDS - 10);
      expect(after.nextInSeconds).toBeLessThanOrEqual(CLEANUP_FAILURE_BACKOFF_SECONDS);
      // Not due again until the backoff has passed by database time.
      expect(await cleanup().runOnce()).toEqual({ status: 'not_due' });
    });

    it('is started by a new Session, which succeeds without waiting for it', async () => {
      const victim = await newSession();
      await expire(victim.view.sessionId, '1 hour');
      await makeCleanupDue();

      const token = generateSessionToken();
      const res = await request(testApp.server).post('/sessions').set(HEADER, token).send({});
      expect(res.status).toBe(201);
      expect(await cleanup().idle()).toMatchObject({ status: 'done', sessions: 1 });
      expect(await sessionExists(victim.view.sessionId)).toBe(false);

      // A resume does not start a run: the cleanup stays due.
      await makeCleanupDue();
      const resumed = await request(testApp.server).post('/sessions').set(HEADER, token).send({});
      expect(resumed.status).toBe(200);
      await cleanup().idle();
      expect((await schedule()).nextInSeconds).toBeLessThanOrEqual(0);
    });
  });

  describe('Examination retention', () => {
    it('keeps the newest 10 per Patient, deletes older ones with their children and counts them', async () => {
      const { token, view } = await newSession();
      const patient = view.patients[1]!;
      const first = await runExamination(token, patient.id);
      const primary = first.findings.find((f) => f.isPrimary)!;
      expect(
        (
          await request(testApp.server)
            .post(`/findings/${primary.id}/autopsy`)
            .set(HEADER, token)
            .send({})
        ).status,
      ).toBe(200);
      expect(
        (
          await request(testApp.server)
            .post(`/findings/${primary.id}/verify-cure`)
            .set(HEADER, token)
            .send({})
        ).status,
      ).toBe(200);
      const verification = await prisma().verificationAttempt.findFirstOrThrow({
        where: { findingId: primary.id },
      });

      const ids = [first.id];
      for (let i = 0; i < 9; i += 1) ids.push((await runExamination(token, patient.id)).id);
      const detail = async (): Promise<PatientDetail> =>
        PatientDetail.parse(
          (await request(testApp.server).get(`/patients/${patient.id}`).set(HEADER, token)).body,
        );
      expect(await prisma().examination.count({ where: { patientId: patient.id } })).toBe(10);
      expect((await detail()).deletedHistoryCount).toBe(0);

      ids.push((await runExamination(token, patient.id)).id);
      const kept = await prisma().examination.findMany({
        where: { patientId: patient.id },
        select: { id: true },
      });
      expect(kept.map((e) => e.id).sort()).toEqual(ids.slice(1).sort());
      expect((await detail()).deletedHistoryCount).toBe(1);

      // The oldest Examination went with every child row.
      expect(await prisma().testCase.count({ where: { examinationId: first.id } })).toBe(0);
      expect(await prisma().finding.count({ where: { examinationId: first.id } })).toBe(0);
      expect(await prisma().autopsyReport.count({ where: { findingId: primary.id } })).toBe(0);
      expect(await prisma().verificationAttempt.count({ where: { id: verification.id } })).toBe(0);
      expect(
        await prisma().executionResult.count({
          where: {
            OR: [
              { examinationId: first.id },
              { verificationId: verification.id },
              { id: { in: [verification.replayResultId, verification.baselineResultId] } },
            ],
          },
        }),
      ).toBe(0);

      // Other Patients of the Session are untouched.
      const admitted = await request(testApp.server)
        .post(`/patients/${view.patients[0]!.id}/admit`)
        .set(HEADER, token)
        .send({});
      expect(admitted.body.deletedHistoryCount).toBe(0);

      const gone = await request(testApp.server)
        .get(`/examinations/${first.id}`)
        .set(HEADER, token);
      expect(gone.status).toBe(404);
    });

    it('never deletes a RUNNING Examination and keeps the one that just finished', async () => {
      const { view } = await newSession();
      const sessionId = view.sessionId;
      const patientId = view.patients[0]!.id;
      // 12 terminal Examinations, oldest first, plus one RUNNING row older than all of them.
      await prisma().$executeRaw`
        INSERT INTO examination (session_id, patient_id, client_request_id, status, reset_epoch,
                                 treatment_version_at_start, started_at, finished_at)
        SELECT ${sessionId}::uuid, ${patientId}::uuid, gen_random_uuid(),
               'COMPLETED'::examination_status, 0, 0,
               now() - make_interval(mins => 100 - i), now() - make_interval(mins => 100 - i)
        FROM generate_series(1, 12) AS i`;
      await prisma().$executeRaw`
        INSERT INTO examination (session_id, patient_id, client_request_id, status, reset_epoch,
                                 treatment_version_at_start, started_at)
        VALUES (${sessionId}::uuid, ${patientId}::uuid, gen_random_uuid(),
                'RUNNING'::examination_status, 0, 0,
                now() - interval '1 day')`;
      const ordered = await prisma().examination.findMany({
        where: { patientId, status: 'COMPLETED' },
        orderBy: { startedAt: 'asc' },
        select: { id: true },
      });
      // The oldest terminal row plays a continued BASELINE_FAILED Examination that just finished.
      const finished = ordered[0]!.id;

      const retention = testApp.app.get(ExaminationRetentionService);
      expect(await retention.prune(sessionId, patientId, finished)).toBe(3);

      const kept = await prisma().examination.findMany({
        where: { patientId },
        select: { id: true, status: true },
      });
      expect(kept).toHaveLength(10);
      expect(kept.filter((e) => e.status === 'RUNNING')).toHaveLength(1);
      const keptIds = new Set(kept.map((e) => e.id));
      expect(keptIds.has(finished)).toBe(true);
      // Kept: RUNNING, the finished one, and the 8 newest terminal ones.
      for (const row of ordered.slice(4)) expect(keptIds.has(row.id)).toBe(true);
      for (const row of ordered.slice(1, 4)) expect(keptIds.has(row.id)).toBe(false);

      const patient = await prisma().patient.findUniqueOrThrow({ where: { id: patientId } });
      expect(patient.deletedHistoryCount).toBe(3);
      expect(await retention.prune(sessionId, patientId, finished)).toBe(0);
    });
  });
});
