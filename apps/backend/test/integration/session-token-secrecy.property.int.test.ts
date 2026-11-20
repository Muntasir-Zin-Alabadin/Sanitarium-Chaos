// Property 16 against PostgreSQL 16 (task 1.12; design 3.4, 10; Req 2.8, 20.3).
// Every case uses a fresh token (fresh Session). The oracle hashes with node:crypto
// directly and never calls the backend's hash helper.
import { createHash } from 'node:crypto';
import fc from 'fast-check';
import request from 'supertest';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createTestConfig } from '../helpers/test-config';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const HEADER = 'X-Session-Token';
const BODY_LIMIT_BYTES = 16 * 1024; // Appendix D request body limit, restated
const UNKNOWN_PATIENT = '6f1c2a7e-8f4b-4c1d-9a2e-3b5c7d9e1f20';

/** Session_Token: base64url of 32 random bytes (generated at runtime, never a literal). */
const tokenArb = fc
  .uint8Array({ minLength: 32, maxLength: 32 })
  .map((bytes) => Buffer.from(bytes).toString('base64url'));

/**
 * Requests that carry the token in the header. Several also place the token where a
 * careless handler could echo it: an unknown body field, the `url` field, a path
 * parameter, the query string, and an oversized body.
 */
const REQUEST_KINDS = [
  'resume',
  'getSession',
  'listPatients',
  'patientDetail',
  'unknownPatient',
  'admit',
  'admitUnknownField',
  'admitUrl',
  'tokenAsPatientId',
  'tokenInQuery',
  'oversizedBody',
  'sessionsUnknownField',
] as const;
type RequestKind = (typeof REQUEST_KINDS)[number];

const caseArb = fc.record({
  token: tokenArb,
  // A second, never-created token produces 401 SESSION_EXPIRED responses.
  strangerToken: tokenArb,
  kinds: fc.array(fc.constantFrom(...REQUEST_KINDS), { minLength: 1, maxLength: 6 }),
  strangerKinds: fc.array(fc.constantFrom<RequestKind>('getSession', 'listPatients', 'admit'), {
    maxLength: 2,
  }),
});

const sha256Hex = (value: string): string =>
  createHash('sha256').update(Buffer.from(value, 'utf8')).digest('hex');

describeWithDatabase('Property 16 (token secrecy)', () => {
  const db = useTestDatabase();
  let testApp: TestApp;
  const logLines: string[] = [];

  beforeAll(async () => {
    testApp = await createTestApp({
      // Info level so every access log line (and every error log line) is captured.
      config: createTestConfig({ LOG_LEVEL: 'info' }),
      logDestination: { write: (line: string) => void logLines.push(line) },
      overrides: [{ token: PrismaService, useValue: db().prisma }],
    });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  function send(kind: RequestKind, token: string, patientId: string): request.Test {
    const server = testApp.server;
    switch (kind) {
      case 'resume':
        return request(server).post('/sessions').set(HEADER, token).send({});
      case 'getSession':
        return request(server).get('/session').set(HEADER, token);
      case 'listPatients':
        return request(server).get('/patients').set(HEADER, token);
      case 'patientDetail':
        return request(server).get(`/patients/${patientId}`).set(HEADER, token);
      case 'unknownPatient':
        return request(server).get(`/patients/${UNKNOWN_PATIENT}`).set(HEADER, token);
      case 'admit':
        return request(server).post(`/patients/${patientId}/admit`).set(HEADER, token).send({});
      case 'admitUnknownField':
        return request(server)
          .post(`/patients/${patientId}/admit`)
          .set(HEADER, token)
          .send({ label: token, payload: { token } });
      case 'admitUrl':
        return request(server)
          .post(`/patients/${patientId}/admit`)
          .set(HEADER, token)
          .send({ url: `https://target.example/${token}` });
      case 'tokenAsPatientId':
        return request(server).get(`/patients/${token}`).set(HEADER, token);
      case 'tokenInQuery':
        return request(server).get(`/patients?t=${token}`).set(HEADER, token);
      case 'oversizedBody':
        return request(server)
          .post(`/patients/${patientId}/admit`)
          .set(HEADER, token)
          .set('Content-Type', 'application/json')
          .send(JSON.stringify({ pad: token.repeat(Math.ceil(BODY_LIMIT_BYTES / 43) + 1) }));
      case 'sessionsUnknownField':
        return request(server).post('/sessions').set(HEADER, token).send({ token });
    }
  }

  function expectNoToken(res: request.Response, token: string): void {
    expect(res.text ?? '').not.toContain(token);
    expect(JSON.stringify(res.headers)).not.toContain(token);
  }

  // Feature: sanitarium-chaos, Property 16: Only the token hash is stored and logged material never contains the token
  // **Validates: Requirements 2.8, 20.3**
  it('stores only the lowercase hex SHA-256 of the token and never logs or returns the token', async () => {
    await fc.assert(
      fc.asyncProperty(caseArb, async ({ token, strangerToken, kinds, strangerKinds }) => {
        fc.pre(token !== strangerToken);
        const linesBefore = logLines.length;

        const created = await request(testApp.server).post('/sessions').set(HEADER, token).send({});
        expect(created.status).toBe(201);
        expectNoToken(created, token);
        const body = created.body as { sessionId: string; patients: { id: string }[] };
        const patientId = body.patients[0]!.id;

        // Stored hash: lowercase hex SHA-256, 64 characters, never the token itself.
        const rows = await db().prisma.$queryRaw<{ token_hash: string; row: string }[]>`
          SELECT token_hash, row_to_json(s)::text AS row FROM session s
          WHERE id = ${body.sessionId}::uuid`;
        expect(rows).toHaveLength(1);
        const stored = rows[0]!;
        expect(stored.token_hash).toBe(sha256Hex(token));
        expect(stored.token_hash).toMatch(/^[0-9a-f]{64}$/);
        expect(stored.token_hash).not.toBe(token);
        expect(stored.row).not.toContain(token);

        for (const kind of kinds) {
          const res = await send(kind, token, patientId);
          expect(res.status).toBeLessThan(500);
          expectNoToken(res, token);
        }
        for (const kind of strangerKinds) {
          const res = await send(kind, strangerToken, patientId);
          expect(res.status).toBe(401);
          expectNoToken(res, strangerToken);
        }

        // Every log line written for this case (access and error lines).
        const written = logLines.slice(linesBefore).join('');
        expect(logLines.length).toBeGreaterThan(linesBefore);
        expect(written).not.toContain(token);
        expect(written).not.toContain(strangerToken);
        // Logs may carry the 8-character hash reference only, never the full hash either.
        expect(written).not.toContain(sha256Hex(token));
      }),
    );
  }, 120_000);
});
