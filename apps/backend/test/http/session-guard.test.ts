// SessionGuard and body validation that run before any database access (task 1.11;
// design 3.4, 4.1 note d; Req 2.6, 2.7, 6.4, 6.9). No database is used: every request
// here is rejected (or served) before a query would run.
import 'reflect-metadata';
import { ErrorEnvelope, generateSessionToken } from '@sanitarium/contracts';
import request from 'supertest';
import { createTestApp, type TestApp } from '../helpers/testing-module';

function expectError(res: request.Response, status: number, code: string): ErrorEnvelope {
  expect(res.status).toBe(status);
  const envelope = ErrorEnvelope.parse(res.body);
  expect(envelope.error.code).toBe(code);
  return envelope;
}

describe('SessionGuard without a database', () => {
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await createTestApp();
  });

  afterAll(async () => {
    await testApp.close();
  });

  it('keeps health routes public (no token needed)', async () => {
    const res = await request(testApp.server).get('/health/live');
    expect(res.status).toBe(200);
  });

  it.each([
    ['GET', '/session'],
    ['GET', '/patients'],
    ['GET', '/patients/6f1c2a7e-8f4b-4c1d-9a2e-3b5c7d9e1f20'],
    ['POST', '/patients/6f1c2a7e-8f4b-4c1d-9a2e-3b5c7d9e1f20/admit'],
    ['POST', '/sessions'],
  ])('%s %s without a token gives 401 SESSION_REQUIRED', async (method, path) => {
    const req =
      method === 'GET'
        ? request(testApp.server).get(path)
        : request(testApp.server).post(path).send({});
    expectError(await req, 401, 'SESSION_REQUIRED');
  });

  it.each(['short', `${'a'.repeat(42)}=`, 'a'.repeat(44), `${'a'.repeat(42)}.`])(
    'a malformed token %p gives 400 MALFORMED_SESSION_TOKEN and is not echoed',
    async (token) => {
      for (const res of [
        await request(testApp.server).post('/sessions').set('X-Session-Token', token).send({}),
        await request(testApp.server).get('/patients').set('X-Session-Token', token),
      ]) {
        const envelope = expectError(res, 400, 'MALFORMED_SESSION_TOKEN');
        expect(envelope.error.field).toBe('X-Session-Token');
        expect(JSON.stringify(res.body)).not.toContain(token);
      }
    },
  );

  it('rejects an unknown field on POST /sessions with 400 UNKNOWN_FIELD', async () => {
    const res = await request(testApp.server)
      .post('/sessions')
      .set('X-Session-Token', generateSessionToken())
      .send({ label: 'mine' });
    expect(expectError(res, 400, 'UNKNOWN_FIELD').error.field).toBe('label');
  });

  it('rejects a URL on POST /sessions with 400 EXTERNAL_NOT_AVAILABLE, not echoed', async () => {
    const res = await request(testApp.server)
      .post('/sessions')
      .set('X-Session-Token', generateSessionToken())
      .send({ url: 'https://target.example/api', headers: { a: 'b' } });
    expect(expectError(res, 400, 'EXTERNAL_NOT_AVAILABLE').error.field).toBe('url');
    expect(JSON.stringify(res.body)).not.toContain('target.example');
  });
});
