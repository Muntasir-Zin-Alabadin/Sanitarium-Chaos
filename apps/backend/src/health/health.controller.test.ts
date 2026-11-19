import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module';
import { loadConfig } from '../config/app-config';
import { MINIMAL_TEST_ENV } from '../config/test-env.fixture';
import { PrismaService } from '../prisma/prisma.service';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  it('GET /health/live returns {"status":"ok"} synchronously', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.forRoot(loadConfig({ LOG_LEVEL: 'silent', ...MINIMAL_TEST_ENV }).config)],
    }).compile();
    const controller = moduleRef.get(HealthController);
    // The client is created but never queried here (it connects lazily).
    expect(typeof moduleRef.get(PrismaService).$queryRaw).toBe('function');

    // Synchronous: no I/O happens (the DB-down case is in the integration test).
    expect(controller.live()).toEqual({ status: 'ok' });
    expect(Reflect.getMetadata(PATH_METADATA, HealthController)).toBe('health');
    expect(Reflect.getMetadata(PATH_METADATA, HealthController.prototype.live)).toBe('live');
    expect(Reflect.getMetadata(METHOD_METADATA, HealthController.prototype.live)).toBe(
      RequestMethod.GET,
    );
    expect(Reflect.getMetadata(PATH_METADATA, HealthController.prototype.ready)).toBe('ready');
    await moduleRef.close();
  });
});
