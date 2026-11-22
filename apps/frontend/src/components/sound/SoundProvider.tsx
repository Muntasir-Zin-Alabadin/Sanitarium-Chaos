'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { EkgReading } from '@sanitarium/contracts';
import { buildBeatStrip } from '@/lib/ekg/beat-strip';
import { createSoundActivation } from '@/lib/sound/activation';
import { createWebAudioBackend, type AudioBackend } from '@/lib/sound/audio-backend';
import { createBeepScheduler } from '@/lib/sound/beep-scheduler';
import { createSoundEngine, type SoundEngine } from '@/lib/sound/engine';
import { getBrowserSoundPref } from '@/lib/sound/sound-pref';
import { createToneTrigger, subscribeAlarm } from '@/lib/sound/triggers';
import { appStore } from '@/state/store';

// SoundProvider (design 4.3.7, Req 27.28a to 27.31, 28.11): one sound engine and one
// AudioContext for the page, created on the first qualifying input. Mounted outside the
// Awakening gate so the alarm announcement and the toggle work in every gate state; the
// engine discards every event until the context is running.

export interface SoundControls {
  readonly engine: SoundEngine;
  readonly enabled: boolean;
  readonly activated: boolean;
  setEnabled(on: boolean): void;
}

const SoundContext = createContext<SoundControls | null>(null);

export function useSound(): SoundControls | null {
  return useContext(SoundContext);
}

const subscribeSoundPref = (listener: () => void) => getBrowserSoundPref().subscribe(listener);
const loadSoundPref = () => getBrowserSoundPref().load();

export function SoundProvider({ children }: { children: ReactNode }) {
  const [engine] = useState(() => createSoundEngine({ enabled: true }));
  const [activated, setActivated] = useState(false);

  useEffect(() => {
    if (typeof window.AudioContext !== 'function') return undefined;
    let backend: AudioBackend | null = null;
    const activation = createSoundActivation({
      target: window,
      createContext: () => new window.AudioContext(),
      onRunning: (context) => {
        backend ??= createWebAudioBackend(context);
        engine.activate(backend);
        setActivated(true);
      },
      onStopped: () => {
        engine.deactivate();
        setActivated(false);
      },
    });
    return () => activation.dispose();
  }, [engine]);

  useEffect(() => subscribeAlarm(appStore, (event) => engine.play(event)), [engine]);

  // The stored preference is read only on the client; the prerender and the hydration pass
  // use the default ON, which plays nothing because no activation input can have occurred
  // yet (design 4.3.7).
  const enabled = useSyncExternalStore(subscribeSoundPref, loadSoundPref, () => true);
  useEffect(() => {
    engine.setEnabled(enabled);
  }, [engine, enabled]);

  const setEnabled = useCallback(
    (on: boolean) => {
      // Mute at once on the audio clock, then persist and re-render.
      engine.setEnabled(on);
      getBrowserSoundPref().save(on);
    },
    [engine],
  );

  const value = useMemo(
    () => ({ engine, enabled, activated, setEnabled }),
    [engine, enabled, activated, setEnabled],
  );
  return <SoundContext.Provider value={value}>{children}</SoundContext.Provider>;
}

/**
 * Sound of the open Room: beat beeps of its large trace and the flatline tone on a change
 * to FLATLINE or on opening a Room already in FLATLINE. `loopStart` is the pen loop start.
 */
export function useRoomSound(reading: EkgReading, loopStart: number): void {
  const sound = useSound();
  const engine = sound?.engine ?? null;
  const live = sound !== null && sound.enabled && sound.activated;
  const strip = useMemo(() => buildBeatStrip(reading), [reading]);
  const [toneTrigger] = useState(createToneTrigger);
  const schedulerRef = useRef<ReturnType<typeof createBeepScheduler> | null>(null);

  useEffect(() => {
    if (engine === null || !live) return undefined;
    const scheduler = createBeepScheduler({
      now: () => performance.now(),
      audioTime: () => engine.currentTime(),
      isHidden: () => document.hidden,
      play: (event) => engine.play(event),
      setInterval: (cb, ms) => window.setInterval(cb, ms),
      clearInterval: (h) => window.clearInterval(h as number),
    });
    schedulerRef.current = scheduler;
    scheduler.start();
    return () => {
      scheduler.stop();
      schedulerRef.current = null;
    };
  }, [engine, live]);

  useEffect(() => {
    schedulerRef.current?.setTrace(strip, loopStart);
  }, [strip, loopStart, live]);

  const state = reading.state;
  useEffect(() => {
    if (toneTrigger(state)) engine?.play({ kind: 'flatline-tone' });
  }, [state, engine, toneTrigger]);
}
