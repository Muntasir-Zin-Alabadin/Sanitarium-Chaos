// HTTP hardening through the full configureApp stack (task 1.5; design 2.5, 3.9, 9, 10,
// Error Handling; Req 23.3, 23.5, 25.8, 2.8, 21.11, 20.5 with C-4). Supertest drives the
// in-memory server; no database is used.
import 'reflect-metadata';
import { createHash, randomBytes } from 'node:crypto';
import { Body, Controller, Get, Post } from '@nestjs/common';
import { ALLOWED_ERROR_STATUSES, ErrorEnvelope } from '@sanitarium/contracts';
import { IsString, MaxLength } from 'class-validator';
import request, { type Response } from 'supertest';
import { ApiException, GENERIC_MESSAGES } from '../../src/http/api-exception';
import { PublicRoute } from '../../src/session/session-access';
import { createTestConfig } from '../helpers/test-config';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const ORIGIN = 'http://localhost:3000';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

class EchoDto {
  @IsString()
  @MaxLength(64)
  name!: string;
}

// Planted at runtime so the source holds no secret-looking literal.
const planted = {
  dbPassword: randomBytes(18).toString('hex'),
  geminiKey: randomBytes(18).toString('hex'),
  token: randomBytes(32).toString('base64url'),
};
const databaseUrl = ['postgresql://app', planted.dbPassword].join(':') + '@db.example/sanitarium';

// Public: these routes exercise the HTTP stack, not the SessionGuard.
@PublicRoute()
@Controller('__test')
class TestRoutesController {
  @Post('echo')
  echo(@Body() body: EchoDto): { name: string } {
    return { name: body.name };
  }

  @Get('boom')
  boom(): never {
    throw new Error(
      `query failed on ${databaseUrl} key ${planted.geminiKey} token ${planted.token}`,
    );
  }

  @Get('capacity')
  capacity(): never {
    throw ApiException.of('CAPACITY', 'The facility is at capacity.', { retryAfterSeconds: 30 });
  }
}

function expectEnvelope(res: Response, status: number, code: string): ErrorEnvelope {
  expect(res.status).toBe(status);
  expect(ALLOWED_ERROR_STATUSES as readonly number[]).toContain(res.status);
  const envelope = ErrorEnvelope.parse(res.body);
  expect(envelope.error.code).toBe(code);
  expect(envelope.requestId).toBe(res.headers['x-request-id']);
  return envelope;
}

function expectCorsAllowed(res: Response): void {
  expect(res.headers['access-control-allow-origin']).toBe(ORIGIN);
  expect(res.headers['access-control-expose-headers']).toBe('Retry-After, X-Request-Id');
  expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  expect(res.headers.vary).toMatch(/\bOrigin\b/);
}

describe('HTTP hardening (configureApp)', () => {
  let testApp: TestApp;
  const logLines: string[] = [];

  beforeAll(async () => {
    const config = createTestConfig({
      LOG_LEVEL: 'info',
      DATABASE_URL: databaseUrl,
      DATABASE_URL_UNPOOLED: databaseUrl,
      GEMINI_API_KEY: planted.geminiKey,
    });
    testApp = await createTestApp({
      config,
      controllers: [TestRoutesController],
      logDestination: { write: (line: string) => void logLines.push(line) },
    });
  });

  afterAll(async () => {
    await testApp.close();
  });

  describe('CORS', () => {
    it('allows the exact Frontend origin on health, without credentials', async () => {
      const res = await request(testApp.server).get('/health/live').set('Origin', ORIGIN);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ status: 'ok' });
      expectCorsAllowed(res);
    });

    it('serves health without an Origin header (Render health check)', async () => {
      const res = await request(testApp.server).get('/health/live');
      expect(res.status).toBe(200);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
      expect(res.headers.vary).toMatch(/\bOrigin\b/);
    });

    it.each(['http://localhost:3000/', 'http://localhost:3001', 'http://evil.example', 'null'])(
      'sends no allow-origin header for %p',
      async (origin) => {
        const res = await request(testApp.server).get('/health/live').set('Origin', origin);
        expect(res.status).toBe(200);
        expect(res.headers['access-control-allow-origin']).toBeUndefined();
        expect(res.headers['access-control-expose-headers']).toBeUndefined();
        expect(res.headers.vary).toMatch(/\bOrigin\b/);
      },
    );

    it('answers an allowed preflight with the exact methods, headers and max age', async () => {
      const res = await request(testApp.server)
        .options('/examinations')
        .set('Origin', ORIGIN)
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'content-type,x-session-token');
      expect(res.status).toBe(204);
      expectCorsAllowed(res);
      expect(res.headers['access-control-allow-methods']).toBe('GET, POST, OPTIONS');
      expect(res.headers['access-control-allow-headers']).toBe('Content-Type, X-Session-Token');
      expect(res.headers['access-control-max-age']).toBe('600');
    });

    it('answers a denied preflight without any allow headers', async () => {
      const res = await request(testApp.server)
        .options('/examinations')
        .set('Origin', 'https://evil.example')
        .set('Access-Control-Request-Method', 'POST');
      expect(res.status).toBe(204);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
      expect(res.headers['access-control-allow-methods']).toBeUndefined();
      expect(res.headers['access-control-allow-headers']).toBeUndefined();
    });

    it('puts CORS headers and Retry-After on error responses', async () => {
      const res = await request(testApp.server).get('/__test/capacity').set('Origin', ORIGIN);
      const envelope = expectEnvelope(res, 503, 'CAPACITY');
      expect(envelope.error.retryAfterSeconds).toBe(30);
      expect(res.headers['retry-after']).toBe('30');
      expectCorsAllowed(res);
    });
  });

  describe('hardening headers and request ids', () => {
    it('removes X-Powered-By, adds helmet headers and does not trust the proxy', async () => {
      const res = await request(testApp.server).get('/health/live');
      expect(res.headers['x-powered-by']).toBeUndefined();
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['content-security-policy']).toBeDefined();
      expect(testApp.app.getHttpAdapter().getInstance().get('trust proxy')).toBe(false);
    });

    it('gives every response a fresh X-Request-Id and ignores a client-sent one', async () => {
      const a = await request(testApp.server).get('/health/live').set('X-Request-Id', 'spoofed');
      const b = await request(testApp.server).get('/health/live');
      expect(a.headers['x-request-id']).toMatch(UUID);
      expect(b.headers['x-request-id']).toMatch(UUID);
      expect(a.headers['x-request-id']).not.toBe(b.headers['x-request-id']);
    });
  });

  describe('error envelope', () => {
    it('returns 404 NOT_FOUND for an unknown route without echoing the path', async () => {
      const res = await request(testApp.server).get('/no/such/route').set('Origin', ORIGIN);
      const envelope = expectEnvelope(res, 404, 'NOT_FOUND');
      expect(envelope.error.message).toBe(GENERIC_MESSAGES.NOT_FOUND);
      expect(JSON.stringify(res.body)).not.toContain('/no/such/route');
      expectCorsAllowed(res);
    });

    it('returns 413 PAYLOAD_TOO_LARGE for a body over 16 KB, with CORS headers', async () => {
      const res = await request(testApp.server)
        .post('/__test/echo')
        .set('Origin', ORIGIN)
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ name: 'x'.repeat(16 * 1024) }));
      expectEnvelope(res, 413, 'PAYLOAD_TOO_LARGE');
      expectCorsAllowed(res);
    });

    it('accepts a body just under 16 KB (then validates it)', async () => {
      const res = await request(testApp.server)
        .post('/__test/echo')
        .send({ name: 'x'.repeat(16 * 1024 - 20) });
      expectEnvelope(res, 400, 'VALIDATION_FAILED');
    });

    it('returns 400 for malformed JSON without echoing the input', async () => {
      const res = await request(testApp.server)
        .post('/__test/echo')
        .set('Content-Type', 'application/json')
        .send('{"name": "secret-ish-input"');
      const envelope = expectEnvelope(res, 400, 'VALIDATION_FAILED');
      expect(envelope.error.message).toBe(GENERIC_MESSAGES.MALFORMED_JSON);
      expect(JSON.stringify(res.body)).not.toContain('secret-ish-input');
    });

    it('returns 400 UNKNOWN_FIELD naming an unknown field', async () => {
      const res = await request(testApp.server)
        .post('/__test/echo')
        .send({ name: 'ok', url: 'https://example.com' });
      const envelope = expectEnvelope(res, 400, 'UNKNOWN_FIELD');
      expect(envelope.error.field).toBe('url');
      expect(JSON.stringify(res.body)).not.toContain('example.com');
    });

    it('returns 400 VALIDATION_FAILED naming an invalid field', async () => {
      const res = await request(testApp.server).post('/__test/echo').send({ name: 42 });
      const envelope = expectEnvelope(res, 400, 'VALIDATION_FAILED');
      expect(envelope.error.field).toBe('name');
    });

    it('passes a valid body through the pipe', async () => {
      const res = await request(testApp.server).post('/__test/echo').send({ name: 'Ledger' });
      expect(res.status).toBe(201);
      expect(res.body).toEqual({ name: 'Ledger' });
    });

    it('returns 500 INTERNAL_ERROR with a generic message and no internals', async () => {
      const res = await request(testApp.server).get('/__test/boom').set('Origin', ORIGIN);
      const envelope = expectEnvelope(res, 500, 'INTERNAL_ERROR');
      expect(envelope.error).toEqual({
        code: 'INTERNAL_ERROR',
        message: GENERIC_MESSAGES.INTERNAL_ERROR,
      });
      const raw = JSON.stringify(res.body);
      for (const internal of [
        'query failed',
        'stack',
        'at ',
        databaseUrl,
        planted.geminiKey,
        planted.token,
      ]) {
        expect(raw).not.toContain(internal);
      }
      expectCorsAllowed(res);
    });
  });

  describe('logging', () => {
    it('logs request ids and a session reference but never secrets, tokens or headers', async () => {
      const cookie = `sid=${randomBytes(12).toString('hex')}`;
      const bearer = `Bearer ${randomBytes(12).toString('hex')}`;
      const res = await request(testApp.server)
        .get('/__test/boom')
        .set('X-Session-Token', planted.token)
        .set('Authorization', bearer)
        .set('Cookie', cookie);
      expect(res.status).toBe(500);
      await new Promise((resolve) => setImmediate(resolve));

      const output = logLines.join('');
      const requestId = String(res.headers['x-request-id']);
      const sessionRef = createHash('sha256').update(planted.token).digest('hex').slice(0, 8);
      expect(output).toContain(requestId);
      expect(output).toContain('request.unexpected_error');
      expect(output).toContain(`"session":"${sessionRef}"`);
      expect(output).toContain('"route":"/__test/boom"');
      for (const secret of [
        planted.token,
        planted.dbPassword,
        databaseUrl,
        planted.geminiKey,
        cookie,
        bearer,
      ]) {
        expect(output).not.toContain(secret);
      }
    });

    it('never logs request bodies', async () => {
      const marker = `body-marker-${randomBytes(6).toString('hex')}`;
      await request(testApp.server).post('/__test/echo').send({ name: marker });
      await request(testApp.server).post('/__test/echo').send({ name: 'ok', extra: marker });
      await new Promise((resolve) => setImmediate(resolve));
      expect(logLines.join('')).not.toContain(marker);
    });
  });
});
