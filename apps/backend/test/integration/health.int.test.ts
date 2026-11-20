// Health endpoints against PostgreSQL 16 (task 1.7; design 3.2.7, 3.10; Req 21.8, 21.9,
// 21.11, 24.5). The runtime PrismaService is replaced by a @prisma/adapter-pg client:
// one pointed at the fresh test database, one at a closed port (database unreachable).
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { ErrorEnvelope, HealthReadyView } from '@sanitarium/contracts';
import request, { type Response } from 'supertest';
import type { PrismaClient } from '../../src/generated/prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import {
  createTestPrismaClient,
  describeWithDatabase,
  useTestDatabase,
} from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const ORIGIN = 'http://localhost:3000';
// Nothing listens on port 1; connections are refused.
const UNREACHABLE_URL = 'postgresql://postgres:postgres@127.0.0.1:1/unreachable';

/** Newest folder in prisma/migrations (what `migrate deploy` applied last). */
function newestMigrationFolder(): string {
  const dir = path.resolve(__dirname, '..', '..', 'prisma', 'migrations');
  const folders = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const newest = folders.at(-1);
  if (!newest) throw new Error('no migration folders');
  return newest;
}

function expectCors(res: Response): void {
  expect(res.headers['access-control-allow-origin']).toBe(ORIGIN);
  expect(res.headers['access-control-expose-headers']).toBe('Retry-After, X-Request-Id');
  expect(res.headers.vary).toMatch(/\bOrigin\b/);
}

async function appWith(prisma: PrismaClient): Promise<TestApp> {
  return createTestApp({ overrides: [{ token: PrismaService, useValue: prisma }] });
}

describeWithDatabase('health endpoints with the database up', () => {
  const db = useTestDatabase();
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await appWith(db().prisma);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('GET /health/ready returns 200 with migrationHead = newest migration folder, with CORS', async () => {
    const res = await request(testApp.server).get('/health/ready').set('Origin', ORIGIN);
    expect(res.status).toBe(200);
    const body = HealthReadyView.parse(res.body);
    expect(body).toEqual({ status: 'ready', migrationHead: newestMigrationFolder() });
    expect(body.migrationHead).toBe('0002_retention_count');
    expect(res.headers['cache-control']).toBe('no-store');
    expectCors(res);
  });

  it('GET /health/live returns 200 with CORS', async () => {
    const res = await request(testApp.server).get('/health/live').set('Origin', ORIGIN);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
    expectCors(res);
  });
});

describe('health endpoints with the database unreachable', () => {
  let prisma: PrismaClient;
  let testApp: TestApp;

  beforeAll(async () => {
    prisma = createTestPrismaClient(UNREACHABLE_URL);
    testApp = await appWith(prisma);
  });

  afterAll(async () => {
    await testApp?.close();
    await prisma?.$disconnect();
  });

  it('GET /health/live still returns 200 (no database access)', async () => {
    const res = await request(testApp.server).get('/health/live').set('Origin', ORIGIN);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
    expectCors(res);
  });

  it('GET /health/ready returns 503 NOT_READY with Retry-After: 3 and CORS after bounded retry', async () => {
    const started = Date.now();
    const res = await request(testApp.server).get('/health/ready').set('Origin', ORIGIN);
    const elapsedMs = Date.now() - started;

    expect(res.status).toBe(503);
    const envelope = ErrorEnvelope.parse(res.body);
    expect(envelope.error.code).toBe('NOT_READY');
    expect(envelope.error.retryAfterSeconds).toBe(3);
    expect(envelope.requestId).toBe(res.headers['x-request-id']);
    expect(res.headers['retry-after']).toBe('3');
    expectCors(res);
    // Three attempts with 0.5 s and 1 s waits between them.
    expect(elapsedMs).toBeGreaterThanOrEqual(1500);
    expect(JSON.stringify(res.body)).not.toContain('127.0.0.1');
  }, 30_000);
});
