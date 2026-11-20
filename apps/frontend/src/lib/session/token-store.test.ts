import { SESSION_STORAGE_KEY, isValidSessionToken } from '@sanitarium/contracts';
import { createTokenStore, type TokenStorage } from './token-store';

/** Map-backed Web Storage stand-in (Jest runs in Node, which has no window storage). */
function mapStorage(): TokenStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
  };
}

const throwing = (): TokenStorage => {
  throw new Error('SecurityError');
};

describe('createTokenStore', () => {
  it('generates a 43-character token and stores it in localStorage first', () => {
    const local = mapStorage();
    const session = mapStorage();
    const state = createTokenStore({
      localStorage: () => local,
      sessionStorage: () => session,
    }).load();
    expect(state.persistence).toBe('localStorage');
    expect(state.created).toBe(true);
    expect(isValidSessionToken(state.token)).toBe(true);
    expect(local.map.get(SESSION_STORAGE_KEY)).toBe(state.token);
    expect(session.map.size).toBe(0);
  });

  it('resumes the stored token on the next load (reload)', () => {
    const local = mapStorage();
    const first = createTokenStore({
      localStorage: () => local,
      sessionStorage: mapStorage,
    }).load();
    const second = createTokenStore({
      localStorage: () => local,
      sessionStorage: mapStorage,
    }).load();
    expect(second).toEqual({ token: first.token, persistence: 'localStorage', created: false });
  });

  it('replaces a malformed stored value', () => {
    const local = mapStorage();
    local.setItem(SESSION_STORAGE_KEY, 'too-short');
    const state = createTokenStore({
      localStorage: () => local,
      sessionStorage: mapStorage,
    }).load();
    expect(state.created).toBe(true);
    expect(local.map.get(SESSION_STORAGE_KEY)).toBe(state.token);
  });

  it('falls back to sessionStorage when localStorage throws', () => {
    const session = mapStorage();
    const state = createTokenStore({
      localStorage: throwing,
      sessionStorage: () => session,
    }).load();
    expect(state.persistence).toBe('sessionStorage');
    expect(session.map.get(SESSION_STORAGE_KEY)).toBe(state.token);
  });

  it('falls back to sessionStorage when a localStorage write throws', () => {
    const session = mapStorage();
    const full: TokenStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    const state = createTokenStore({
      localStorage: () => full,
      sessionStorage: () => session,
    }).load();
    expect(state.persistence).toBe('sessionStorage');
  });

  it('keeps the token in memory when no storage works, and reuses it', () => {
    const store = createTokenStore({ localStorage: throwing, sessionStorage: throwing });
    const first = store.load();
    expect(first.persistence).toBe('memory');
    expect(first.created).toBe(true);
    expect(store.load()).toEqual({ token: first.token, persistence: 'memory', created: false });
  });

  it('replace() stores a different new token', () => {
    const local = mapStorage();
    const store = createTokenStore({ localStorage: () => local, sessionStorage: mapStorage });
    const first = store.load();
    const next = store.replace();
    expect(next.token).not.toBe(first.token);
    expect(next.created).toBe(true);
    expect(local.map.get(SESSION_STORAGE_KEY)).toBe(next.token);
  });
});
