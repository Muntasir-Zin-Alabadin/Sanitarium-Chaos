import { z } from 'zod';
import { disableZodJit } from './index';

describe('Zod jitless config (task 1.20, CSP)', () => {
  it('is on as soon as the package entry is loaded, before any explicit call', () => {
    expect(z.config().jitless).toBe(true);
  });

  it('builds and parses schemas without the eval probe', () => {
    const probe = jest.spyOn(globalThis, 'Function');
    disableZodJit();
    const schema = z.object({ a: z.string() }).strict();
    expect(schema.parse({ a: 'x' })).toEqual({ a: 'x' });
    expect(() => schema.parse({ a: 'x', b: 1 })).toThrow();
    expect(probe).not.toHaveBeenCalled();
    probe.mockRestore();
  });
});
