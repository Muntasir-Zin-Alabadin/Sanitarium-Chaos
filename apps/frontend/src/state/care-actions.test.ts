import { PatientView, generateSessionToken } from '@sanitarium/contracts';
import { ApiError } from '@/lib/api/api-error';
import { createApiClient } from '@/lib/api/client';
import { PRIMARY, autopsyView, verificationView } from '@/lib/care/__fixtures__/care';
import { RESET_HISTORY_NOTICE } from '@/lib/care/view-model';
import { PATIENT_ID } from '@/lib/examination/__fixtures__/examination';
import {
  applyTreatment,
  careErrorText,
  copyToClipboard,
  loadFindingDetail,
  requestAutopsy,
  resetPatient,
  verifyCure,
} from './care-actions';
import { createAppStore } from './store';

const BASE = 'https://api.example.test';
const token = generateSessionToken();
const deps = { now: () => 0, random: () => 0.5, online: () => true };

const vulnerable = {
  state: 'VULNERABLE' as const,
  version: 0,
  resetEpoch: 0,
  treatmentTitle: 'Guard the ledger transfer',
  resolves: 'Unhandled negative amount',
};
const treated = { ...vulnerable, state: 'TREATED' as const, version: 1 };

const patient = PatientView.parse({
  id: PATIENT_ID,
  seedKey: 'LEDGER_TRANSFER',
  label: 'Ledger / Transfer',
  method: 'POST',
  route: '/demo/ledger/transfer',
  framework: 'nestjs',
  expectedBaseline: { status: 200, contentType: 'application/json', bodyAssertions: [] },
  baselinePayload: { amount: 10 },
  treatment: vulnerable,
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function setup(...responses: Response[]) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift();
    return next === undefined
      ? Promise.reject(new TypeError('no response'))
      : Promise.resolve(next);
  };
  const client = createApiClient({
    baseUrl: BASE,
    getToken: () => token,
    fetch: fetchImpl as unknown as typeof fetch,
  });
  const store = createAppStore();
  store.getState().setPatients([patient]);
  return { calls, client, store };
}

describe('requestAutopsy and loadFindingDetail', () => {
  it('stores the Autopsy and announces its source', async () => {
    const { calls, client, store } = setup(json(200, autopsyView()));
    await requestAutopsy(store, client, PRIMARY.id, deps);
    expect(calls[0]?.url).toBe(`${BASE}/findings/${PRIMARY.id}/autopsy`);
    expect(calls[0]?.init.method).toBe('POST');
    const care = store.getState().care.byFinding[PRIMARY.id];
    expect(care?.autopsy?.id).toBe(autopsyView().id);
    expect(care?.pending).toBeNull();
    expect(store.getState().announcement).toBe('Autopsy report ready (DETERMINISTIC FALLBACK)');
  });

  it('shows plain text for NOT_APPLICABLE', async () => {
    const { client, store } = setup(
      json(400, { error: { code: 'NOT_APPLICABLE', message: 'x' }, requestId: 'r' }),
    );
    await requestAutopsy(store, client, PRIMARY.id, deps);
    expect(store.getState().care.byFinding[PRIMARY.id]?.error).toBe(
      'No autopsy is available for a valid rejection.',
    );
  });

  it('loads the stored Autopsy and attempts once', async () => {
    const detail = {
      ...PRIMARY,
      autopsy: autopsyView(),
      verifications: [verificationView('FAIL'), verificationView('PASS')],
    };
    const { calls, client, store } = setup(json(200, detail));
    await loadFindingDetail(store, client, PRIMARY.id, deps);
    await loadFindingDetail(store, client, PRIMARY.id, deps);
    expect(calls.map((c) => c.url)).toEqual([`${BASE}/findings/${PRIMARY.id}`]);
    const care = store.getState().care.byFinding[PRIMARY.id];
    expect(care?.verifications.map((v) => v.result)).toEqual(['FAIL', 'PASS']);
    expect(care?.autopsy).not.toBeNull();
  });
});

describe('applyTreatment and resetPatient', () => {
  it('replaces the Patient Treatment_State from the response and confirms it', async () => {
    const { calls, client, store } = setup(
      json(200, { alreadyApplied: false, treatment: treated }),
    );
    await applyTreatment(store, client, PATIENT_ID, deps);
    expect(calls[0]?.url).toBe(`${BASE}/patients/${PATIENT_ID}/treatment`);
    const state = store.getState();
    expect(state.patients.byId[PATIENT_ID]?.treatment).toEqual(treated);
    expect(state.care.byPatient[PATIENT_ID]?.notice).toBe(
      'Treatment applied: Guard the ledger transfer. Simulated patch active (version 1).',
    );
    expect(state.announcement).toBe(state.care.byPatient[PATIENT_ID]?.notice);
  });

  it('reset restores the response state and says history was preserved', async () => {
    const after = { ...vulnerable, version: 2, resetEpoch: 1 };
    const { calls, client, store } = setup(json(200, { alreadyInitial: false, treatment: after }));
    store.getState().setPatientTreatment(PATIENT_ID, treated);
    await resetPatient(store, client, PATIENT_ID, deps);
    expect(calls[0]?.url).toBe(`${BASE}/patients/${PATIENT_ID}/reset`);
    expect(store.getState().patients.byId[PATIENT_ID]?.treatment).toEqual(after);
    expect(store.getState().care.byPatient[PATIENT_ID]?.notice).toBe(RESET_HISTORY_NOTICE);
  });

  it('keeps the Treatment_State on a 409 and shows plain text', async () => {
    const { client, store } = setup(
      json(409, { error: { code: 'EXAMINATION_IN_PROGRESS', message: 'x' }, requestId: 'r' }),
    );
    await applyTreatment(store, client, PATIENT_ID, deps);
    expect(store.getState().patients.byId[PATIENT_ID]?.treatment).toEqual(vulnerable);
    expect(store.getState().care.byPatient[PATIENT_ID]).toMatchObject({
      pending: null,
      error: 'An Examination is running for this patient. Try again when it finishes.',
    });
  });
});

describe('verifyCure', () => {
  it('appends each attempt and refreshes the Treatment_State from its snapshot', async () => {
    const { calls, client, store } = setup(
      json(200, verificationView('FAIL')),
      json(200, verificationView('PASS')),
    );
    await verifyCure(store, client, PATIENT_ID, PRIMARY.id, deps);
    await verifyCure(store, client, PATIENT_ID, PRIMARY.id, deps);
    expect(calls.map((c) => c.url)).toEqual([
      `${BASE}/findings/${PRIMARY.id}/verify-cure`,
      `${BASE}/findings/${PRIMARY.id}/verify-cure`,
    ]);
    const state = store.getState();
    expect(state.care.byFinding[PRIMARY.id]?.verifications.map((v) => v.result)).toEqual([
      'FAIL',
      'PASS',
    ]);
    expect(state.patients.byId[PATIENT_ID]?.treatment).toMatchObject({
      state: 'TREATED',
      version: 1,
      treatmentTitle: 'Guard the ledger transfer',
    });
    expect(state.announcement).toBe('Verify Cure PASS for the tested payload');
  });

  it('stores NOT_COVERED without an attempt', async () => {
    const { client, store } = setup(
      json(200, { result: 'NOT_COVERED', explanation: 'Not the primary weakness.' }),
    );
    await verifyCure(store, client, PATIENT_ID, PRIMARY.id, deps);
    const care = store.getState().care.byFinding[PRIMARY.id];
    expect(care?.verifications).toEqual([]);
    expect(care?.notCovered?.explanation).toBe('Not the primary weakness.');
  });
});

describe('careErrorText and copyToClipboard', () => {
  it('maps timeouts per action without internals', () => {
    const timeout = new ApiError({ kind: 'timeout', method: 'POST', path: '/x' });
    expect(careErrorText(timeout, 'verify')).toMatch(/^No response within 20 s\./);
    expect(careErrorText(timeout, 'autopsy')).toMatch(/^No response within 25 s\./);
    expect(careErrorText(new Error('boom'), 'reset')).toBe('The reset request failed.');
  });

  it('reports whether the Clipboard API accepted the text', async () => {
    const written: string[] = [];
    const ok = { writeText: (t: string) => (written.push(t), Promise.resolve()) };
    expect(await copyToClipboard('code', ok)).toBe(true);
    expect(written).toEqual(['code']);
    expect(await copyToClipboard('code', undefined)).toBe(false);
    const denied = { writeText: () => Promise.reject(new Error('denied')) };
    expect(await copyToClipboard('code', denied)).toBe(false);
  });
});
