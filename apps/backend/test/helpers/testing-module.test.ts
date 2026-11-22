import 'reflect-metadata';
import { HealthController } from '../../src/health/health.controller';
import { NotConfiguredGeminiGateway } from '../../src/gemini/genai-gateway';
import { FakeGeminiGateway } from './fake-gemini-gateway';
import { createTestingModule, GEMINI_GATEWAY } from './testing-module';

describe('createTestingModule', () => {
  it('compiles the full AppModule by default', async () => {
    const moduleRef = await createTestingModule();
    expect(moduleRef.get(HealthController).live()).toEqual({ status: 'ok' });
    await moduleRef.close();
  });

  it('provides the NOT_CONFIGURED gateway when no Gemini key is set', async () => {
    const moduleRef = await createTestingModule();
    expect(moduleRef.get(GEMINI_GATEWAY)).toBeInstanceOf(NotConfiguredGeminiGateway);
    await moduleRef.close();
  });

  it('replaces the Gemini gateway provider with the given fake', async () => {
    const fakeGateway = new FakeGeminiGateway();
    const moduleRef = await createTestingModule({ geminiGateway: fakeGateway });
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
