import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module';
import { loadConfig } from '../config/app-config';
import { MINIMAL_TEST_ENV } from '../config/test-env.fixture';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  it('GET /health/live returns {"status":"ok"}', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.forRoot(loadConfig(MINIMAL_TEST_ENV).config)],
    }).compile();
    const controller = moduleRef.get(HealthController);

    expect(controller.live()).toEqual({ status: 'ok' });
    expect(Reflect.getMetadata(PATH_METADATA, HealthController)).toBe('health');
    expect(Reflect.getMetadata(PATH_METADATA, HealthController.prototype.live)).toBe('live');
    expect(Reflect.getMetadata(METHOD_METADATA, HealthController.prototype.live)).toBe(
      RequestMethod.GET,
    );
    await moduleRef.close();
  });
});
