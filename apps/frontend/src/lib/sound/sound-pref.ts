// Sound_Toggle persistence (design 4.3.7, Req 27.32, 27.33). Key `sanitarium.sound.v1`,
// values "on" and "off". Order: localStorage, then sessionStorage when localStorage throws,
// then memory for the page lifetime. A missing or unrecognized value means ON. Callers use
// it only on the client (event handlers or a `useSyncExternalStore` client snapshot); the
// static export prerender and hydration use the default ON.

export const SOUND_PREF_KEY = 'sanitarium.sound.v1'; // gitleaks:allow (storage key name, not a secret)

export type SoundPrefStorage = Pick<Storage, 'getItem' | 'setItem'>;

export interface SoundPrefDeps {
  /** Getters, because merely reading `window.localStorage` can throw. */
  localStorage: () => SoundPrefStorage;
  sessionStorage: () => SoundPrefStorage;
}

export interface SoundPrefStore {
  /** True for ON. */
  load(): boolean;
  /** Stores the value and notifies every subscriber. */
  save(on: boolean): void;
  /** For `useSyncExternalStore`; returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
}

/** "off" is OFF; anything else, including a missing value, is ON. */
export function parseSoundPref(value: string | null | undefined): boolean {
  return value !== 'off';
}

export function createSoundPrefStore(deps: SoundPrefDeps): SoundPrefStore {
  const backends = [deps.localStorage, deps.sessionStorage];
  let memory: string | null = null;
  const listeners = new Set<() => void>();
  const write = (value: string) => {
    for (const storage of backends) {
      try {
        storage().setItem(SOUND_PREF_KEY, value);
        return;
      } catch {
        // storage unavailable: try the next one
      }
    }
    memory = value;
  };

  return {
    load() {
      // A storage that reads but cannot write leaves no value, so a missing value also
      // falls through to where `save` would have written it.
      for (const storage of backends) {
        try {
          const value = storage().getItem(SOUND_PREF_KEY);
          if (value !== null) return parseSoundPref(value);
        } catch {
          // storage unavailable: try the next one
        }
      }
      return parseSoundPref(memory);
    },
    save(on) {
      write(on ? 'on' : 'off');
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

let browserStore: SoundPrefStore | null = null;

/** Preference store over the browser storages. Call only inside effects or handlers. */
export function getBrowserSoundPref(): SoundPrefStore {
  browserStore ??= createSoundPrefStore({
    localStorage: () => window.localStorage,
    sessionStorage: () => window.sessionStorage,
  });
  return browserStore;
}
