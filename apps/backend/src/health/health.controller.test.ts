import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  it('GET /health/live returns {"status":"ok"}', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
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
