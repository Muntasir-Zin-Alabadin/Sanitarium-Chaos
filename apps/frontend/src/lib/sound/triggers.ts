import type { EkgState } from '@sanitarium/contracts';
import { patientShortName } from '@/lib/ekg/waveform';
import type { AppStore } from '@/state/store';
import type { SoundEvent } from './engine';

// Flatline tone and alarm triggers (design 4.3.7, Req 27.28b, 27.28c, 28.11). The alarm
// follows each response with a Newly_Observed_Flatline (`observeFlatlines` sets
// `flatlines.pendingAlarm` to that response's sequence number), whatever view is open.
// Its announcement goes to the single live region whether sound is on or off.

export function alarmAnnouncement(patientLabel: string): string {
  return `Alarm: flatline recorded for ${patientShortName(patientLabel)} patient`;
}

/**
 * Plays the alarm and pushes its announcement once per response. Responses observed
 * before the subscription (none at app start) are not replayed.
 */
export function subscribeAlarm(store: AppStore, play: (event: SoundEvent) => boolean): () => void {
  let last = store.getState().flatlines.pendingAlarm;
  return store.subscribe((state) => {
    const seq = state.flatlines.pendingAlarm;
    if (seq === null || seq === last) return;
    last = seq;
    const patientId = state.flatlines.alarmPatientId;
    const patient = patientId === null ? undefined : state.patients.byId[patientId];
    play({ kind: 'alarm' });
    state.announce(alarmAnnouncement(patient?.label ?? 'Unknown'));
  });
}

/**
 * Flatline tone trigger of one open Room: true on a change to FLATLINE, and on the first
 * reading when the Room opens already in FLATLINE. Never twice for one change.
 */
export function createToneTrigger(): (state: EkgState) => boolean {
  let previous: EkgState | null = null;
  return (state) => {
    const fire = state === 'FLATLINE' && previous !== 'FLATLINE';
    previous = state;
    return fire;
  };
}
