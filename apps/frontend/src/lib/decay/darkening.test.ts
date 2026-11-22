import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DECAY_STAGES } from '@sanitarium/contracts';
import { createAppStore } from '@/state/store';
import { decideDarkening, examinationResults, verificationResults } from './darkening';

// DIMMING flicker and DARK darkening once per response (task 5.28, design 4.3.8.3).

const OPEN = 'patient-open';
const CLOSED = 'patient-closed';
const result = (id: string, flatline: boolean) => ({ id, flatline });

function storeWithOpenRoom() {
  const store = createAppStore();
  store.getState().selectPatient(OPEN, { mirror: false });
  return store;
}

describe('observeFlatlines', () => {
  it('one response with several new flatlines leaves one token and darkens once', () => {
    const store = storeWithOpenRoom();
    const fresh = store
      .getState()
      .observeFlatlines(OPEN, [result('a', true), result('b', true), result('c', false)]);
    expect(fresh.map((r) => r.id)).toEqual(['a', 'b']);
    const token = store.getState().flatlines.pendingDarkening;
    expect(token).toEqual({ patientId: OPEN, responseSeq: 1 });

    const first = decideDarkening({
      scope: 'room',
      viewKey: OPEN,
      pending: token,
      previousStage: 'STERILE',
      stage: 'DARK',
      reducedMotion: false,
    });
    expect(first).toEqual({ darken: true, consume: true });
    store.getState().consumeDarkening(token!.responseSeq);
    expect(store.getState().flatlines.pendingDarkening).toBeNull();

    // The same results again are not new: no second token.
    expect(store.getState().observeFlatlines(OPEN, [result('a', true)])).toEqual([]);
    expect(store.getState().flatlines.pendingDarkening).toBeNull();
  });

  it('a closed Room never gets the token; the alarm still records the response', () => {
    const store = storeWithOpenRoom();
    store.getState().observeFlatlines(CLOSED, [result('x', true)]);
    expect(store.getState().flatlines.pendingDarkening).toBeNull();
    expect(store.getState().flatlines.pendingAlarm).toBe(1);
  });

  it('the ward never uses a token, even one for the open Room', () => {
    for (const previousStage of DECAY_STAGES) {
      expect(
        decideDarkening({
          scope: 'ward',
          viewKey: 'ward',
          pending: { patientId: OPEN, responseSeq: 1 },
          previousStage,
          stage: 'DARK',
          reducedMotion: false,
        }),
      ).toEqual({ darken: false, consume: false });
    }
  });

  it('a reload shows DARK at once: flatlines loaded as history are never new', () => {
    const store = storeWithOpenRoom();
    const view = { baseline: result('base', false), results: [result('a', true)] };
    store.getState().markFlatlinesSeen(examinationResults(view));
    expect(store.getState().observeFlatlines(OPEN, examinationResults(view))).toEqual([]);
    expect(store.getState().flatlines.pendingDarkening).toBeNull();
  });

  it('a Verify Cure replay flatline is new; its before evidence is history', () => {
    const store = storeWithOpenRoom();
    store.getState().markFlatlinesSeen([result('before', true)]);
    const attempt = {
      before: result('before', true),
      after: { replay: result('replay', true), baseline: result('valid', false) },
    };
    const fresh = store.getState().observeFlatlines(OPEN, verificationResults([attempt]));
    expect(fresh.map((r) => r.id)).toEqual(['replay']);
  });

  it('switching the open Room drops a pending token', () => {
    const store = storeWithOpenRoom();
    store.getState().observeFlatlines(OPEN, [result('a', true)]);
    store.getState().selectPatient(CLOSED, { mirror: false });
    expect(store.getState().flatlines.pendingDarkening).toBeNull();
  });
});

describe('decideDarkening', () => {
  const pending = { patientId: OPEN, responseSeq: 3 };

  it('a Room already DARK consumes the token without a second crossfade', () => {
    expect(
      decideDarkening({
        scope: 'room',
        viewKey: OPEN,
        pending,
        previousStage: 'DARK',
        stage: 'DARK',
        reducedMotion: false,
      }),
    ).toEqual({ darken: false, consume: true });
  });

  it('waits while the stage is not DARK yet', () => {
    expect(
      decideDarkening({
        scope: 'room',
        viewKey: OPEN,
        pending,
        previousStage: 'STERILE',
        stage: 'STERILE',
        reducedMotion: false,
      }),
    ).toEqual({ darken: false, consume: false });
  });

  it('reduced motion switches to DARK at once', () => {
    expect(
      decideDarkening({
        scope: 'room',
        viewKey: OPEN,
        pending,
        previousStage: 'DIMMING',
        stage: 'DARK',
        reducedMotion: true,
      }),
    ).toEqual({ darken: false, consume: true });
  });
});

describe('decay-motion.css', () => {
  const css = readFileSync(
    join(__dirname, '..', '..', 'components', 'decay', 'decay-motion.css'),
    'utf8',
  );
  const motionBlock = css.slice(css.indexOf('@media (prefers-reduced-motion: no-preference)'));

  it('reduced motion disables the flicker and the crossfade', () => {
    expect(motionBlock.length).toBeLessThan(css.length);
    for (const rule of ['animation: sc-flicker-room', 'transition: background-color']) {
      expect(css.indexOf(rule)).toBeGreaterThan(css.indexOf('@media (prefers-reduced-motion'));
    }
    expect(motionBlock).not.toContain("[data-motion='reduced']");
    expect(motionBlock.match(/\[data-motion='full'\]/g)?.length).toBeGreaterThanOrEqual(8);
  });

  it('flickers at 0.5 Hz between the declared levels and crossfades over 2000 ms linear', () => {
    expect(css.match(/2s ease-in-out infinite/g)).toHaveLength(3);
    for (const surface of ['room', 'casing', 'paper']) {
      expect(css).toContain(`background-color: var(--sc-${surface});`);
      expect(css).toContain(`background-color: var(--sc-${surface}-low);`);
    }
    expect(css).toContain('transition: background-color 2000ms linear;');
  });
});
