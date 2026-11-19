import 'reflect-metadata';
import { HealthController } from '../../src/health/health.controller';
import { createTestingModule, GEMINI_GATEWAY } from './testing-module';

describe('createTestingModule', () => {
  it('compiles the full AppModule by default', async () => {
    const moduleRef = await createTestingModule();
    expect(moduleRef.get(HealthController).live()).toEqual({ status: 'ok' });
    await moduleRef.close();
  });

  it('replaces the Gemini gateway provider with the given fake', async () => {
    const liveGateway = { name: 'live' };
    const fakeGateway = { name: 'fake' };
    const moduleRef = await createTestingModule({
      providers: [{ provide: GEMINI_GATEWAY, useValue: liveGateway }],
      geminiGateway: fakeGateway,
    });
    expect(moduleRef.get(GEMINI_GATEWAY)).toBe(fakeGateway);
    await moduleRef.close();
  });

  it('applies other provider overrides', async () => {
    const token = Symbol('other');
    const moduleRef = await createTestingModule({
      imports: [],
      providers: [{ provide: token, useValue: 1 }],
      overrides: [{ token, useValue: 2 }],
    });
    expect(moduleRef.get(token)).toBe(2);
    await moduleRef.close();
  });
});
