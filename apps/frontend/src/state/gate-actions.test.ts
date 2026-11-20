import { ApiError } from '@/lib/api/api-error';
import { previousSessionWasLost, reportApiFailure, restoreSelection } from './gate-actions';
import { createAppStore, type AppStore } from './store';

const A = '3f2b8c1e-5d4a-4b6c-8e9f-0a1b2c3d4e5f';
const B = '7a1b2c3d-4e5f-4a6b-9c8d-0e1f2a3b4c5d';
const deps = { now: () => 1000, random: () => 0.5, online: () => true };

function activeStore(): AppStore {
  const store = createAppStore();
  const { dispatchGate } = store.getState();
  dispatchGate({ type: 'START', now: 0 });
  dispatchGate({
    type: 'PROBE_RESULT',
    seq: store.getState().gate.seq,
    outcome: { kind: 'http', status: 200 },
    now: 10,
    random: 0.5,
  });
  dispatchGate({ type: 'OPEN', seq: store.getState().gate.seq });
  dispatchGate({
    type: 'SESSION_RESULT',
    seq: store.getState().gate.seq,
    outcome: { kind: 'ok' },
    now: 20,
    random: 0.5,
  });
  return store;
}

const httpError = (status: number, code?: 'SESSION_EXPIRED' | 'CAPACITY' | 'NOT_FOUND') =>
  new ApiError({
    kind: 'http',
    method: 'GET',
    path: '/session',
    status,
    ...(code === undefined ? {} : { error: { code, message: 'x' } }),
  });

describe('reportApiFailure', () => {
  it('turns 401 SESSION_EXPIRED into a new Session initialization', () => {
    const store = activeStore();
    expect(reportApiFailure(store, httpError(401, 'SESSION_EXPIRED'), deps)).toBe(true);
    expect(store.getState().gate).toMatchObject({ status: 'SESSION_INIT', replaceToken: true });
  });

  it('turns a network error or 502 into WAKING', () => {
    const store = activeStore();
    expect(reportApiFailure(store, httpError(502), deps)).toBe(true);
    expect(store.getState().gate.status).toBe('WAKING');
  });

  it('leaves other errors to the caller', () => {
    const store = activeStore();
    expect(reportApiFailure(store, httpError(404, 'NOT_FOUND'), deps)).toBe(false);
    expect(reportApiFailure(store, httpError(503, 'CAPACITY'), deps)).toBe(false);
    expect(store.getState().gate.status).toBe('ACTIVE');
  });
});

describe('session bootstrap helpers', () => {
  it('reports a lost previous Session only for a stored token that needed a new Session', () => {
    expect(previousSessionWasLost(true, true)).toBe(true);
    expect(previousSessionWasLost(true, false)).toBe(false);
    expect(previousSessionWasLost(false, true)).toBe(false);
  });

  it('restores ?patient= only for a Patient of this Session', () => {
    expect(restoreSelection(`?patient=${A.toUpperCase()}`, [A, B])).toEqual({
      kind: 'select',
      patientId: A,
    });
    expect(restoreSelection('?patient=7a1b2c3d-0000-4000-8000-000000000000', [A, B])).toEqual({
      kind: 'clear',
    });
    expect(restoreSelection('?patient=junk', [A])).toEqual({ kind: 'clear' });
    expect(restoreSelection('', [A])).toEqual({ kind: 'none' });
  });
});
