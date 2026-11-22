// Sound activation gating (design 4.3.7, Req 27.31). Capture-phase listeners on `window`
// for `pointerdown`, `keydown` (not a modifier key alone) and `touchend`. The first
// qualifying input creates the one AudioContext (or reuses it) and calls `resume()` inside
// the handler. Sound counts as activated only once the context is `running`; until then the
// listeners stay attached and the next input tries again. If the context later leaves
// `running`, activation ends and the listeners are attached again. Nothing is queued.

export const ACTIVATION_EVENTS = ['pointerdown', 'keydown', 'touchend'] as const;

/** A keydown of only one of these keys does not activate sound. */
export const MODIFIER_KEYS: ReadonlySet<string> = new Set([
  'Shift',
  'Control',
  'Alt',
  'AltGraph',
  'Meta',
  'CapsLock',
  'Fn',
]);

export interface ActivationInput {
  readonly type: string;
  readonly key?: string;
}

export function isActivationInput(event: ActivationInput): boolean {
  if (event.type === 'keydown') return !MODIFIER_KEYS.has(event.key ?? '');
  return event.type === 'pointerdown' || event.type === 'touchend';
}

/** The subset of `AudioContext` the gate uses. */
export interface ActivationContext {
  readonly state: string;
  resume(): Promise<void>;
  addEventListener(type: 'statechange', listener: () => void): void;
  removeEventListener(type: 'statechange', listener: () => void): void;
}

export interface ActivationTarget {
  addEventListener(
    type: string,
    listener: (event: ActivationInput) => void,
    options: { capture: boolean },
  ): void;
  removeEventListener(
    type: string,
    listener: (event: ActivationInput) => void,
    options: { capture: boolean },
  ): void;
}

export interface SoundActivationDeps<C extends ActivationContext> {
  target: ActivationTarget;
  /** Creates the AudioContext; may throw when Web Audio is unavailable. */
  createContext(): C;
  /** The context is running: the engine may play from now on. */
  onRunning(context: C): void;
  /** The context left `running`. */
  onStopped(): void;
}

export interface SoundActivation {
  readonly activated: boolean;
  dispose(): void;
}

export function createSoundActivation<C extends ActivationContext>(
  deps: SoundActivationDeps<C>,
): SoundActivation {
  let context: C | null = null;
  let activated = false;
  let listening = false;
  let disposed = false;
  const capture = { capture: true };

  const update = () => {
    if (disposed || context === null) return;
    const running = context.state === 'running';
    if (running && !activated) {
      activated = true;
      detach();
      deps.onRunning(context);
    } else if (!running && activated) {
      activated = false;
      deps.onStopped();
      attach();
    }
  };

  const onInput = (event: ActivationInput) => {
    if (disposed || activated || !isActivationInput(event)) return;
    if (context === null) {
      try {
        context = deps.createContext();
      } catch {
        return;
      }
      context.addEventListener('statechange', update);
    }
    let pending: Promise<void>;
    try {
      pending = context.resume();
    } catch {
      update();
      return;
    }
    pending.then(update, update);
    update();
  };

  function attach() {
    if (listening || disposed) return;
    listening = true;
    for (const type of ACTIVATION_EVENTS) deps.target.addEventListener(type, onInput, capture);
  }

  function detach() {
    if (!listening) return;
    listening = false;
    for (const type of ACTIVATION_EVENTS) deps.target.removeEventListener(type, onInput, capture);
  }

  attach();

  return {
    get activated() {
      return activated;
    },
    dispose() {
      disposed = true;
      detach();
      context?.removeEventListener('statechange', update);
    },
  };
}
