import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module';
import { loadConfig } from '../config/app-config';
import { MINIMAL_TEST_ENV } from '../config/test-env.fixture';
import { PrismaService } from './prisma.service';

describe('PrismaService', () => {
  it('is provided by AppModule and disconnects when the app closes', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.forRoot(loadConfig({ LOG_LEVEL: 'silent', ...MINIMAL_TEST_ENV }).config)],
    }).compile();
    const prisma = moduleRef.get(PrismaService);
    const disconnect = jest.spyOn(prisma, '$disconnect');

    await moduleRef.close();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});
