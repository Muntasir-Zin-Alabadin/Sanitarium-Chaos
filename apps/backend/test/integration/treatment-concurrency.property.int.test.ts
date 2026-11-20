// Property 11 against PostgreSQL 16 (task 2.19; design 3.8; Req 17.9). Concurrent apply and
// reset requests on one Patient run on a listening server, so their transactions really
// race for the treatment_state row lock. The oracle searches every sequential ordering of
// the requests for one whose per-request results and final state match what was observed.
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import fc from 'fast-check';
import { ApplyTreatmentResponse, ResetPatientResponse, SessionView } from '@sanitarium/contracts';
import request from 'supertest';
import { PrismaService } from '../../src/prisma/prisma.service';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const HEADER = 'X-Session-Token';

type Kind = 'apply' | 'reset';

interface State {
  readonly state: 'VULNERABLE' | 'TREATED';
  readonly version: number;
  readonly resetEpoch: number;
}

interface Observed {
  readonly kind: Kind;
  readonly already: boolean;
  readonly after: State;
}

/** Sequential semantics of design 3.8: the state after one request and its "already" flag. */
function next(s: State, kind: Kind): { already: boolean; after: State } {
  if (kind === 'apply') {
    if (s.state === 'TREATED') return { already: true, after: s };
    return { already: false, after: { ...s, state: 'TREATED', version: s.version + 1 } };
  }
  if (s.state === 'VULNERABLE') return { already: true, after: s };
  return {
    already: false,
    after: { state: 'VULNERABLE', version: s.version + 1, resetEpoch: s.resetEpoch + 1 },
  };
}

const sameState = (a: State, b: State): boolean =>
  a.state === b.state && a.version === b.version && a.resetEpoch === b.resetEpoch;

/** True when some ordering of `observed` replays from `start` to `final` with every result. */
function hasSequentialOrdering(start: State, observed: readonly Observed[], final: State): boolean {
  const used = new Array<boolean>(observed.length).fill(false);
  const search = (s: State, depth: number): boolean => {
    if (depth === observed.length) return sameState(s, final);
    for (const [i, o] of observed.entries()) {
      if (used[i]) continue;
      const r = next(s, o.kind);
      if (r.already !== o.already || !sameState(r.after, o.after)) continue;
      used[i] = true;
      if (search(r.after, depth + 1)) return true;
      used[i] = false;
    }
    return false;
  };
  return search(start, 0);
}

const caseArb = fc.record({
  patient: fc.nat({ max: 2 }),
  // Sequential setup brings the Patient to a varied starting state and epoch.
  setup: fc.array(fc.constantFrom<Kind>('apply', 'reset'), { maxLength: 4 }),
  concurrent: fc.array(fc.constantFrom<Kind>('apply', 'reset'), { minLength: 2, maxLength: 6 }),
});

describeWithDatabase('Property 11 (concurrent apply and reset)', () => {
  const db = useTestDatabase();
  let testApp: TestApp;
  let baseUrl: string;

  beforeAll(async () => {
    testApp = await createTestApp({ overrides: [{ token: PrismaService, useValue: db().prisma }] });
    await new Promise<void>((resolve) => testApp.server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(testApp.server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await testApp?.close();
  });

  const call = (kind: Kind, token: string, patientId: string) =>
    request(baseUrl)
      .post(`/patients/${patientId}/${kind === 'apply' ? 'treatment' : 'reset'}`)
      .set(HEADER, token)
      .send({});

  function observe(kind: Kind, res: request.Response): Observed {
    expect(res.status).toBe(200);
    if (kind === 'apply') {
      const body = ApplyTreatmentResponse.parse(res.body);
      return { kind, already: body.alreadyApplied, after: body.treatment };
    }
    const body = ResetPatientResponse.parse(res.body);
    expect(body.resetEvent === undefined).toBe(body.alreadyInitial);
    return { kind, already: body.alreadyInitial, after: body.treatment };
  }

  // Feature: sanitarium-chaos, Property 11: Concurrent apply and reset serialize
  // **Validates: Requirements 17.9**
  it('ends in the state of one sequential ordering, with one ResetEvent per effective reset', async () => {
    const { prisma } = db();
    await fc.assert(
      fc.asyncProperty(caseArb, async (c) => {
        const token = randomBytes(32).toString('base64url');
        const created = await request(baseUrl).post('/sessions').set(HEADER, token).send({});
        expect(created.status).toBe(201);
        const session = SessionView.parse(created.body);
        const patientId = session.patients[c.patient]!.id;
        for (const kind of c.setup) observe(kind, await call(kind, token, patientId));

        const startRow = await prisma.treatmentState.findUniqueOrThrow({ where: { patientId } });
        const start: State = startRow;
        const eventsBefore = await prisma.resetEvent.count({ where: { patientId } });

        const responses = await Promise.all(c.concurrent.map((k) => call(k, token, patientId)));
        const observed = responses.map((res, i) => observe(c.concurrent[i]!, res));

        const final: State = await prisma.treatmentState.findUniqueOrThrow({
          where: { patientId },
        });
        expect(hasSequentialOrdering(start, observed, final)).toBe(true);
        const effectiveResets = observed.filter((o) => o.kind === 'reset' && !o.already).length;
        expect(await prisma.resetEvent.count({ where: { patientId } })).toBe(
          eventsBefore + effectiveResets,
        );
        // The other Patients of the Session were not touched (Req 17.8).
        const others = await prisma.treatmentState.findMany({
          where: { sessionId: session.sessionId, NOT: { patientId } },
          select: { state: true, version: true, resetEpoch: true },
        });
        expect(others).toEqual([
          { state: 'VULNERABLE', version: 0, resetEpoch: 0 },
          { state: 'VULNERABLE', version: 0, resetEpoch: 0 },
        ]);
      }),
      // Each case races up to 6 row-locking transactions in PostgreSQL; 30 runs keep it short.
      { numRuns: 30 },
    );
  }, 300_000);
});
