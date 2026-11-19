import { isAllowedOrigin } from './cors';

describe('isAllowedOrigin', () => {
  const allowed = 'https://sanitarium-chaos.onrender.com';

  it('accepts only the exact configured origin', () => {
    expect(isAllowedOrigin(allowed, allowed)).toBe(true);
  });

  it.each([
    undefined,
    '',
    'null',
    'https://sanitarium-chaos.onrender.com/',
    'https://SANITARIUM-CHAOS.onrender.com',
    'http://sanitarium-chaos.onrender.com',
    'https://sanitarium-chaos.onrender.com.evil.example',
    'https://evil-sanitarium-chaos.onrender.com',
    'https://sanitarium-chaos.onrender.com:443',
  ])('rejects %p', (origin) => {
    expect(isAllowedOrigin(origin, allowed)).toBe(false);
  });
});
