import {
  SOUND_PREF_KEY,
  createSoundPrefStore,
  parseSoundPref,
  type SoundPrefStorage,
} from './sound-pref';

// Sound_Toggle persistence (task 5.36, design 4.3.7, Req 27.32, 27.33).

class MemoryStorage implements SoundPrefStorage {
  readonly items = new Map<string, string>();
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, value);
  }
}

const broken = (): SoundPrefStorage => {
  throw new Error('storage disabled');
};

describe('sound preference', () => {
  it('treats a missing or unknown value as ON and only "off" as OFF', () => {
    expect(parseSoundPref(null)).toBe(true);
    expect(parseSoundPref('on')).toBe(true);
    expect(parseSoundPref('OFF')).toBe(true);
    expect(parseSoundPref('0')).toBe(true);
    expect(parseSoundPref('off')).toBe(false);
  });

  it('writes "on" and "off" to localStorage under sanitarium.sound.v1', () => {
    const local = new MemoryStorage();
    const store = createSoundPrefStore({
      localStorage: () => local,
      sessionStorage: () => new MemoryStorage(),
    });
    expect(store.load()).toBe(true);
    store.save(false);
    expect(local.items.get(SOUND_PREF_KEY)).toBe('off');
    expect(store.load()).toBe(false);
    store.save(true);
    expect(local.items.get(SOUND_PREF_KEY)).toBe('on');
    // A reload builds a new store over the same storage.
    local.setItem(SOUND_PREF_KEY, 'off');
    expect(createSoundPrefStore({ localStorage: () => local, sessionStorage: broken }).load()).toBe(
      false,
    );
  });

  it('notifies subscribers on save until they unsubscribe', () => {
    const store = createSoundPrefStore({
      localStorage: () => new MemoryStorage(),
      sessionStorage: broken,
    });
    const listener = jest.fn();
    const unsubscribe = store.subscribe(listener);
    store.save(false);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    store.save(true);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('falls back to sessionStorage when localStorage throws, then to memory', () => {
    const session = new MemoryStorage();
    const withSession = createSoundPrefStore({
      localStorage: broken,
      sessionStorage: () => session,
    });
    withSession.save(false);
    expect(session.items.get(SOUND_PREF_KEY)).toBe('off');
    expect(withSession.load()).toBe(false);

    const memoryOnly = createSoundPrefStore({ localStorage: broken, sessionStorage: broken });
    expect(memoryOnly.load()).toBe(true);
    memoryOnly.save(false);
    expect(memoryOnly.load()).toBe(false);
  });
});
