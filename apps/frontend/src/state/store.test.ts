import { readPatientParam, withPatientParam } from './selection-url';
import { createAppStore } from './store';

const PATIENT = '3f2b8c1e-5d4a-4b6c-8e9f-0a1b2c3d4e5f';

describe('selection URL helpers', () => {
  it('reads a valid patient UUID and lowercases it', () => {
    expect(readPatientParam(`?patient=${PATIENT.toUpperCase()}`)).toBe(PATIENT);
  });

  it.each(['', '?patient=', '?patient=not-a-uuid', '?other=1'])('ignores %p', (search) => {
    expect(readPatientParam(search)).toBeNull();
  });

  it('sets and removes the patient param and keeps other params', () => {
    const set = withPatientParam('https://web.example/?x=1#top', PATIENT);
    expect(set).toBe(`/?x=1&patient=${PATIENT}#top`);
    expect(withPatientParam(`https://web.example${set}`, null)).toBe('/?x=1#top');
  });
});

describe('app store skeleton', () => {
  it('starts in CHECKING with no session, patients or selection', () => {
    const state = createAppStore().getState();
    expect(state.gate.status).toBe('CHECKING');
    expect(state.session).toEqual({
      token: null,
      persistence: null,
      view: null,
      previousExpired: false,
    });
    expect(state.patients).toEqual({ ids: [], byId: {} });
    expect(state.selection.patientId).toBeNull();
  });

  it('records the token state and the expired notice flag', () => {
    const store = createAppStore();
    store
      .getState()
      .setToken(
        { token: 'x'.repeat(10), persistence: 'memory', created: true },
        { previousExpired: true },
      );
    expect(store.getState().session.persistence).toBe('memory');
    expect(store.getState().session.previousExpired).toBe(true);
  });

  it('selects a patient without touching the URL when mirror is false', () => {
    const store = createAppStore();
    store.getState().selectPatient(PATIENT, { mirror: false });
    expect(store.getState().selection.patientId).toBe(PATIENT);
  });
});
