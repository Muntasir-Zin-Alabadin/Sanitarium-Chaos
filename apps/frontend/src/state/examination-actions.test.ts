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
  examinationBusy,
  examinationErrorText,
  loadLatestExamination,
  resumeExamination,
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

/** Fake clock: `sleep` advances it; every sleep is recorded. */
function clockDeps(ids: string[] = []) {
  let clock = 0;
  const sleeps: number[] = [];
  return {
    sleeps,
    deps: {
      newId: () => ids.shift() ?? REQUEST_ID,
      now: () => clock,
      random: () => 0.5,
      online: () => true,
      sleep: (ms: number) => {
        sleeps.push(ms);
        clock += ms;
        return Promise.resolve();
      },
    },
  };
}

const deps = clockDeps().deps;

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
    expect(examinationErrorText(timeout)).toMatch(/^No answer from the facility\./);
    expect(examinationErrorText(new Error('boom'))).toBe('The Examination request failed.');
  });
});

const EXAM_PATH = `${BASE}/examinations/${EXAMINATION_ID}`;
const running = () => completedView({ status: 'RUNNING', finishedAt: undefined });
const envelope = (code: string, extra: Record<string, unknown> = {}) => ({
  error: { code, message: 'x', ...extra },
  requestId: 'req-1',
});
const withRetryAfter = (status: number, body: unknown, seconds: number) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Retry-After': String(seconds) },
  });

/** Moves the gate to ACTIVE so reportApiFailure takes over connection loss and 401. */
function activate(store: ReturnType<typeof createAppStore>) {
  const s = () => store.getState();
  s().dispatchGate({ type: 'START', now: 0 });
  s().dispatchGate({
    type: 'PROBE_RESULT',
    seq: s().gate.seq,
    outcome: { kind: 'http', status: 200 },
    now: 0,
    random: 0.5,
  });
  s().dispatchGate({ type: 'OPEN', seq: s().gate.seq });
  s().dispatchGate({
    type: 'SESSION_RESULT',
    seq: s().gate.seq,
    outcome: { kind: 'ok' },
    now: 0,
    random: 0.5,
  });
  expect(s().gate.status).toBe('ACTIVE');
}

describe('202 and polling (Req 29.7, 29.8)', () => {
  it('polls GET /examinations/:id every 1.5 s after a 202 until a terminal status', async () => {
    const { deps: d, sleeps } = clockDeps([REQUEST_ID, 'run-1']);
    const { calls, client, store } = setup(
      json(202, running()),
      json(200, running()),
      json(200, completedView({ status: 'INTERRUPTED', abortReason: 'lease_expired' })),
    );
    await beginExamination(store, client, PATIENT_ID, d);
    expect(calls.map((c) => c.url)).toEqual([`${BASE}/examinations`, EXAM_PATH, EXAM_PATH]);
    expect(sleeps).toEqual([1500, 1500]);
    const entry = store.getState().examination.byPatient[PATIENT_ID];
    expect(entry?.view?.status).toBe('INTERRUPTED');
    expect(entry?.poll?.state).toMatchObject({ phase: 'STOPPED', stopReason: 'TERMINAL' });
    expect(store.getState().announcement).toBe(
      'EXAMINATION INTERRUPTED. 2 completed, 1 not executed',
    );
  });

  it('sends no status check after a terminal 200', async () => {
    const { calls, client, store } = setup(json(200, completedView()));
    await beginExamination(store, client, PATIENT_ID, clockDeps().deps);
    expect(calls).toHaveLength(1);
    expect(store.getState().examination.byPatient[PATIENT_ID]?.poll).toBeNull();
  });

  it('slows down on 503 with Retry-After and shows the capacity notice', async () => {
    const { deps: d, sleeps } = clockDeps();
    const { client, store } = setup(
      json(202, running()),
      withRetryAfter(503, envelope('CAPACITY'), 20),
      json(200, completedView()),
    );
    const seen: string[] = [];
    store.subscribe((s) => {
      const slow = s.examination.byPatient[PATIENT_ID]?.poll?.state.slowdown;
      if (slow) seen.push(slow);
    });
    await beginExamination(store, client, PATIENT_ID, d);
    expect(sleeps).toEqual([1500, 20_000]);
    expect(seen).toContain('capacity');
    expect(store.getState().examination.byPatient[PATIENT_ID]?.view?.status).toBe('COMPLETED');
  });

  it('polls a RUNNING Examination found on reload', async () => {
    const { calls, client, store } = setup(json(200, running()), json(200, completedView()));
    store.getState().updatePatient({ ...patient, latestExaminationId: EXAMINATION_ID });
    await loadLatestExamination(store, client, PATIENT_ID, clockDeps().deps);
    expect(calls.map((c) => c.url)).toEqual([EXAM_PATH, EXAM_PATH]);
    expect(store.getState().examination.byPatient[PATIENT_ID]?.view?.status).toBe('COMPLETED');
  });

  it('hands a 401 during polling to the gate (new Session)', async () => {
    const { client, store } = setup(json(202, running()), json(401, envelope('SESSION_EXPIRED')));
    activate(store);
    await beginExamination(store, client, PATIENT_ID, clockDeps().deps);
    expect(store.getState().gate.status).toBe('SESSION_INIT');
    expect(store.getState().gate.replaceToken).toBe(true);
  });
});

describe('re-send after a lost answer (Req 7.11)', () => {
  it('re-sends the same clientRequestId after a dropped connection, then polls the 202', async () => {
    const { deps: d, sleeps } = clockDeps([REQUEST_ID, 'run-1']);
    const { calls, client, store } = setup(
      // The proxy answers 502: the request may have arrived, so the same id is re-sent.
      new Response(null, { status: 502 }),
      json(202, running()),
      json(200, completedView()),
    );
    await beginExamination(store, client, PATIENT_ID, d);
    const posts = calls.filter((c) => c.url === `${BASE}/examinations`);
    expect(posts).toHaveLength(2);
    expect(posts.map((c) => JSON.parse(String(c.init.body)).clientRequestId)).toEqual([
      REQUEST_ID,
      REQUEST_ID,
    ]);
    expect(sleeps[0]).toBe(1500);
    expect(store.getState().examination.byPatient[PATIENT_ID]?.view?.status).toBe('COMPLETED');
  });

  it('stops re-sending after the window and leaves the gate to recover', async () => {
    const { deps: d, sleeps } = clockDeps();
    const { calls, client, store } = setup();
    activate(store);
    await beginExamination(store, client, PATIENT_ID, d);
    expect(sleeps).toEqual([1500, 3000, 6000, 12_000, 24_000, 30_000, 30_000, 30_000]);
    expect(calls).toHaveLength(9);
    const entry = store.getState().examination.byPatient[PATIENT_ID];
    expect(entry).toMatchObject({ pending: false, recover: true, clientRequestId: REQUEST_ID });
    expect(store.getState().gate.status).toBe('WAKING');
  });

  it('resumeExamination re-sends the original clientRequestId once', async () => {
    const { calls, client, store } = setup(json(200, completedView()));
    store.getState().updateExamination(PATIENT_ID, (e) => ({
      ...e,
      clientRequestId: 'kept-id',
      recover: true,
    }));
    await resumeExamination(store, client, PATIENT_ID, clockDeps(['other']).deps);
    expect(JSON.parse(String(calls[0]?.init.body)).clientRequestId).toBe('kept-id');
    expect(store.getState().examination.byPatient[PATIENT_ID]?.recover).toBe(false);
    await resumeExamination(store, client, PATIENT_ID, clockDeps().deps);
    expect(calls).toHaveLength(1);
  });
});

describe('capacity and quota rejections', () => {
  it('shows the capacity notice and refuses a retry before Retry-After', async () => {
    const { deps: d } = clockDeps();
    const { calls, client, store } = setup(
      withRetryAfter(503, envelope('CAPACITY'), 30),
      json(200, completedView()),
    );
    await beginExamination(store, client, PATIENT_ID, d);
    const entry = store.getState().examination.byPatient[PATIENT_ID];
    expect(entry?.limit).toMatchObject({ kind: 'CAPACITY', retryAtMs: 30_000 });
    expect(entry?.error).toBeNull();
    expect(store.getState().announcement).toMatch(/^FACILITY AT CAPACITY\./);
    expect(examinationBusy(entry!, 29_999)).toBe(true);

    await beginExamination(store, client, PATIENT_ID, d);
    expect(calls).toHaveLength(1);
    await d.sleep(30_000);
    await beginExamination(store, client, PATIENT_ID, d);
    expect(calls).toHaveLength(2);
    expect(store.getState().examination.byPatient[PATIENT_ID]?.limit).toBeNull();
  });

  it('shows the quota remaining and reset time from the 429 metadata', async () => {
    const limit = {
      scope: 'session',
      name: 'session_execution_quota',
      store: 'database',
      limit: 300,
      windowSeconds: 86400,
      remaining: 3,
      resetsAt: '2026-11-22T10:00:00.000Z',
    };
    const { client, store } = setup(withRetryAfter(429, envelope('RATE_LIMITED', { limit }), 600));
    await beginExamination(store, client, PATIENT_ID, clockDeps().deps);
    expect(store.getState().examination.byPatient[PATIENT_ID]?.limit).toMatchObject({
      kind: 'QUOTA',
      remaining: 3,
      resetsAt: '2026-11-22T10:00:00.000Z',
      retryAfterSeconds: 600,
    });
  });
});

describe('continue with a lost answer', () => {
  it('polls the Examination by id instead of re-sending continue', async () => {
    const { calls, client, store } = setup(
      new Response(null, { status: 504 }),
      json(200, completedView()),
    );
    await continueExamination(store, client, PATIENT_ID, EXAMINATION_ID, clockDeps().deps);
    expect(calls.map((c) => c.url)).toEqual([`${EXAM_PATH}/continue`, EXAM_PATH]);
    expect(store.getState().examination.byPatient[PATIENT_ID]?.view?.status).toBe('COMPLETED');
  });
});
