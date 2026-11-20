import { PatientView, generateSessionToken } from '@sanitarium/contracts';
import { createApiClient } from '@/lib/api/client';
import {
  EXAMINATION_ID,
  PATIENT_ID,
  completedView,
} from '@/lib/examination/__fixtures__/examination';
import {
  admitPatient,
  beginExamination,
  continueExamination,
  examinationErrorText,
  loadLatestExamination,
} from './examination-actions';
import { createAppStore } from './store';
import { ApiError } from '@/lib/api/api-error';

const BASE = 'https://api.example.test';
const REQUEST_ID = '5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b';
const token = generateSessionToken();

const patient = PatientView.parse({
  id: PATIENT_ID,
  seedKey: 'LEDGER_TRANSFER',
  label: 'Ledger / Transfer',
  method: 'POST',
  route: '/demo/ledger/transfer',
  framework: 'nestjs',
  expectedBaseline: { status: 200, contentType: 'application/json', bodyAssertions: [] },
  baselinePayload: { amount: 10 },
  treatment: {
    state: 'VULNERABLE',
    version: 0,
    resetEpoch: 0,
    treatmentTitle: 'Guard the ledger transfer',
    resolves: 'Unhandled negative amount',
  },
});

const deps = {
  newId: () => REQUEST_ID,
  now: () => 0,
  random: () => 0.5,
  online: () => true,
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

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

describe('beginExamination', () => {
  it('sends patientId and a clientRequestId, then stores the view and its findings', async () => {
    const view = completedView();
    const { calls, client, store } = setup(json(200, view));
    await beginExamination(store, client, PATIENT_ID, deps);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${BASE}/examinations`);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      patientId: PATIENT_ID,
      clientRequestId: REQUEST_ID,
    });
    const state = store.getState();
    const entry = state.examination.byPatient[PATIENT_ID];
    expect(entry).toMatchObject({ pending: false, error: null, clientRequestId: REQUEST_ID });
    expect(entry?.view?.id).toBe(EXAMINATION_ID);
    expect(Object.keys(state.findings.byId)).toHaveLength(view.findings.length);
    expect(state.announcement).toBe(
      'Examination completed: 1 anomaly in 2 tests. Flatline recorded.',
    );
  });

  it('does not start a second request while one is pending', async () => {
    const { calls, client, store } = setup(json(200, completedView()));
    store.getState().setExaminationPending(PATIENT_ID, 'other');
    await beginExamination(store, client, PATIENT_ID, deps);
    expect(calls).toHaveLength(0);
  });

  it('shows plain error text for a 409 and keeps the previous view', async () => {
    const { client, store } = setup(
      json(409, {
        error: { code: 'EXAMINATION_IN_PROGRESS', message: 'An Examination is running.' },
        requestId: 'req-1',
      }),
    );
    await beginExamination(store, client, PATIENT_ID, deps);
    const entry = store.getState().examination.byPatient[PATIENT_ID];
    expect(entry).toMatchObject({
      pending: false,
      view: null,
      error: 'An Examination is already running for this patient.',
    });
  });
});

describe('continueExamination and loadLatestExamination', () => {
  it('continues a BASELINE_FAILED Examination with POST /examinations/:id/continue', async () => {
    const { calls, client, store } = setup(json(200, completedView()));
    await continueExamination(store, client, PATIENT_ID, EXAMINATION_ID, deps);
    expect(calls[0]?.url).toBe(`${BASE}/examinations/${EXAMINATION_ID}/continue`);
    expect(store.getState().examination.byPatient[PATIENT_ID]?.view?.status).toBe('COMPLETED');
  });

  it('loads the latest Examination once when the Patient has one', async () => {
    const { calls, client, store } = setup(json(200, completedView()));
    store.getState().updatePatient({ ...patient, latestExaminationId: EXAMINATION_ID });
    await loadLatestExamination(store, client, PATIENT_ID, deps);
    await loadLatestExamination(store, client, PATIENT_ID, deps);
    expect(calls.map((c) => c.url)).toEqual([`${BASE}/examinations/${EXAMINATION_ID}`]);
    expect(store.getState().examination.byPatient[PATIENT_ID]?.view?.id).toBe(EXAMINATION_ID);
  });
});

describe('admitPatient', () => {
  it('selects the Patient and stores the admit response', async () => {
    const admitted = { ...patient, latestExaminationId: EXAMINATION_ID };
    const { calls, client, store } = setup(json(200, admitted));
    await admitPatient(store, client, PATIENT_ID, deps);
    expect(calls[0]?.url).toBe(`${BASE}/patients/${PATIENT_ID}/admit`);
    expect(store.getState().selection.patientId).toBe(PATIENT_ID);
    expect(store.getState().patients.byId[PATIENT_ID]?.latestExaminationId).toBe(EXAMINATION_ID);
  });
});

describe('examinationErrorText', () => {
  it('maps capacity, quota and timeout without internals', () => {
    const capacity = new ApiError({
      kind: 'http',
      method: 'POST',
      path: '/examinations',
      status: 503,
      error: { code: 'CAPACITY', message: 'x' },
      retryAfterSeconds: 30,
    });
    expect(examinationErrorText(capacity)).toBe('The facility is at capacity. Try again in 30 s.');
    const timeout = new ApiError({ kind: 'timeout', method: 'POST', path: '/examinations' });
    expect(examinationErrorText(timeout)).toMatch(/^No response within 105 s\./);
    expect(examinationErrorText(new Error('boom'))).toBe('The Examination request failed.');
  });
});
