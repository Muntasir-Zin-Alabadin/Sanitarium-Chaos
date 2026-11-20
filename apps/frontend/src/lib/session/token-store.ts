import {
  SESSION_STORAGE_KEY,
  generateSessionToken,
  isValidSessionToken,
} from '@sanitarium/contracts';

// Session_Token storage (Req 2.1, design 4.3.1, security rules "Sessions and tokens").
// Order: localStorage key `sanitarium.session.v1`, then sessionStorage when
// localStorage throws, then memory with the notice "Session will not survive a reload".
// Browser storage is touched only when load() or replace() runs, and callers run
// those only inside effects (the static export prerender has no window).

export type TokenPersistence = 'localStorage' | 'sessionStorage' | 'memory';

export interface TokenState {
  token: string;
  persistence: TokenPersistence;
  /** True when this call generated the token (no valid stored token was found). */
  created: boolean;
}

/** The part of the Web Storage API the store uses. */
export type TokenStorage = Pick<Storage, 'getItem' | 'setItem'>;

export interface TokenStoreDeps {
  /** Getters, because merely reading `window.localStorage` can throw. */
  localStorage: () => TokenStorage;
  sessionStorage: () => TokenStorage;
  generate?: () => string;
}

export interface TokenStore {
  /** Returns the stored token, or generates and stores a new one. */
  load(): TokenState;
  /** Generates and stores a new token (after SESSION_EXPIRED, Req 2.7). */
  replace(): TokenState;
}

export const MEMORY_ONLY_NOTICE = 'Session will not survive a reload';

export function createTokenStore(deps: TokenStoreDeps): TokenStore {
  const generate = deps.generate ?? (() => generateSessionToken());
  const backends: ReadonlyArray<[Exclude<TokenPersistence, 'memory'>, () => TokenStorage]> = [
    ['localStorage', deps.localStorage],
    ['sessionStorage', deps.sessionStorage],
  ];
  let memoryToken: string | null = null;

  /** Writes and reads back; any exception or mismatch means the storage is unusable. */
  function tryWrite(storage: () => TokenStorage, token: string): boolean {
    try {
      const target = storage();
      target.setItem(SESSION_STORAGE_KEY, token);
      return target.getItem(SESSION_STORAGE_KEY) === token;
    } catch {
      return false;
    }
  }

  function store(token: string): TokenState {
    for (const [persistence, storage] of backends) {
      if (tryWrite(storage, token)) return { token, persistence, created: true };
    }
    memoryToken = token;
    return { token, persistence: 'memory', created: true };
  }

  return {
    load() {
      for (const [persistence, storage] of backends) {
        try {
          const existing = storage().getItem(SESSION_STORAGE_KEY);
          if (isValidSessionToken(existing))
            return { token: existing, persistence, created: false };
          const token = generate();
          if (tryWrite(storage, token)) return { token, persistence, created: true };
        } catch {
          // storage unavailable: fall through to the next one
        }
      }
      if (isValidSessionToken(memoryToken)) {
        return { token: memoryToken, persistence: 'memory', created: false };
      }
      return store(generate());
    },
    replace() {
      return store(generate());
    },
  };
}

let browserStore: TokenStore | null = null;

/** Token store over the browser storages. Call only inside effects or event handlers. */
export function getBrowserTokenStore(): TokenStore {
  browserStore ??= createTokenStore({
    localStorage: () => window.localStorage,
    sessionStorage: () => window.sessionStorage,
  });
  return browserStore;
}
