import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { CONTRACTS_VERSION, FACILITY_NAME } from '@sanitarium/contracts';
import { AppController } from './app.controller';
import { AppModule } from './app.module';
import { loadConfig } from './config/app-config';
import { MINIMAL_TEST_ENV } from './config/test-env.fixture';

describe('AppController', () => {
  it('returns the facility name from @sanitarium/contracts', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.forRoot(loadConfig(MINIMAL_TEST_ENV).config)],
    }).compile();
    const controller = moduleRef.get(AppController);

    expect(controller.getInfo()).toEqual({
      name: FACILITY_NAME,
      contractsVersion: CONTRACTS_VERSION,
    });
    expect(FACILITY_NAME).toBe('Sanitarium Chaos');

    await moduleRef.close();
  });
});
