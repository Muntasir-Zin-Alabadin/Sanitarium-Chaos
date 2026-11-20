import {
  ApplyTreatmentResponse,
  AutopsyView,
  DEFAULT_LIMITS,
  ErrorEnvelope,
  ExaminationSummary,
  ExaminationView,
  FindingDetailView,
  FRONTEND_TIMINGS,
  HealthReadyView,
  PatientDetail,
  PatientView,
  ResetPatientResponse,
  SESSION_TOKEN_HEADER,
  SessionView,
  VerifyCureResponse,
  isValidSessionToken,
} from '@sanitarium/contracts';
import { ApiError } from './api-error';

// API client (design 4.1, 4.3.1, 4.3.2). Every call goes to the absolute origin from
// NEXT_PUBLIC_API_BASE_URL (never a relative /api path), every response body is
// parsed with its strict contracts schema, and the Session_Token travels only in the
// X-Session-Token header. Re-send and polling policies (Examination 202, SESSION_EXPIRED)
// belong to the store slices that call this client.

/** Anything with a Zod-style safeParse. Avoids a direct zod dependency in the Frontend. */
interface Schema<T> {
  safeParse(input: unknown): { success: true; data: T } | { success: false };
}

export interface ApiTimeouts {
  probeMs: number;
  defaultMs: number;
  examinationMs: number;
  autopsyMs: number;
  verifyCureMs: number;
}

export const DEFAULT_API_TIMEOUTS: ApiTimeouts = {
  probeMs: FRONTEND_TIMINGS.readinessProbeTimeoutMs,
  defaultMs: FRONTEND_TIMINGS.defaultRequestTimeoutMs,
  examinationMs: FRONTEND_TIMINGS.examinationRequestTimeoutMs,
  autopsyMs: FRONTEND_TIMINGS.autopsyRequestTimeoutMs,
  verifyCureMs: FRONTEND_TIMINGS.verifyCureRequestTimeoutMs,
};

export interface ApiClientOptions {
  /** Validated origin, normally `getApiBaseUrl()`. */
  baseUrl: string;
  /** Current Session_Token, read at call time. */
  getToken: () => string | null;
  /** Defaults to the global fetch, looked up at call time. */
  fetch?: typeof fetch;
  timeouts?: Partial<ApiTimeouts>;
}

/** A parsed success body plus the HTTP status (for 200 versus 201 or 202). */
export interface ApiResult<T> {
  status: number;
  data: T;
}

interface Call<T> {
  method: 'GET' | 'POST';
  path: string;
  schema: Schema<T>;
  timeoutMs: number;
  auth: boolean;
  body?: unknown;
}

const PatientList = PatientView.array().length(DEFAULT_LIMITS.demoLabPatientsPerSession);
const ExaminationSummaryList = ExaminationSummary.array().max(
  DEFAULT_LIMITS.examinationsRetainedPerPatient,
);

const seg = (id: string) => encodeURIComponent(id);

function parseRetryAfter(header: string | null): number | undefined {
  if (header === null || !/^\d{1,6}$/.test(header.trim())) return undefined;
  return Number.parseInt(header.trim(), 10);
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  if (text === '') return { ok: false };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

export function createApiClient(options: ApiClientOptions) {
  const timeouts: ApiTimeouts = { ...DEFAULT_API_TIMEOUTS, ...options.timeouts };
  const fetchImpl = (input: string, init: RequestInit) =>
    (options.fetch ?? globalThis.fetch)(input, init);

  async function attempt<T>(call: Call<T>): Promise<ApiResult<T>> {
    const { method, path } = call;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (call.auth) {
      const token = options.getToken();
      if (!isValidSessionToken(token))
        throw new ApiError({ kind: 'no_session_token', method, path });
      headers[SESSION_TOKEN_HEADER] = token;
    }
    if (call.body !== undefined) headers['Content-Type'] = 'application/json';

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), call.timeoutMs);
    let response: Response;
    let text: string;
    try {
      response = await fetchImpl(`${options.baseUrl}${path}`, {
        method,
        headers,
        body: call.body === undefined ? undefined : JSON.stringify(call.body),
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
      });
      text = await response.text();
    } catch {
      throw new ApiError({ kind: controller.signal.aborted ? 'timeout' : 'network', method, path });
    } finally {
      clearTimeout(timer);
    }

    const json = parseJson(text);
    if (!response.ok) {
      const envelope = json.ok ? ErrorEnvelope.safeParse(json.value) : { success: false as const };
      const parsed = envelope.success ? envelope.data : undefined;
      throw new ApiError({
        kind: 'http',
        method,
        path,
        status: response.status,
        error: parsed?.error,
        requestId: parsed?.requestId ?? response.headers.get('X-Request-Id') ?? undefined,
        retryAfterSeconds:
          parseRetryAfter(response.headers.get('Retry-After')) ?? parsed?.error.retryAfterSeconds,
      });
    }
    const result = json.ok ? call.schema.safeParse(json.value) : { success: false as const };
    if (!result.success) {
      throw new ApiError({ kind: 'invalid_response', method, path, status: response.status });
    }
    return { status: response.status, data: result.data };
  }

  /** GET reads retry once on timeout (design 4.3.2); writes surface the error. */
  async function request<T>(call: Call<T>): Promise<ApiResult<T>> {
    try {
      return await attempt(call);
    } catch (err) {
      if (call.method === 'GET' && err instanceof ApiError && err.kind === 'timeout') {
        return attempt(call);
      }
      throw err;
    }
  }

  const get = <T>(path: string, schema: Schema<T>, timeoutMs = timeouts.defaultMs) =>
    request({ method: 'GET', path, schema, timeoutMs, auth: true });
  const post = <T>(path: string, schema: Schema<T>, timeoutMs = timeouts.defaultMs, body = {}) =>
    request({ method: 'POST', path, schema, timeoutMs, auth: true, body });
  const data = async <T>(result: Promise<ApiResult<T>>) => (await result).data;

  return {
    /** `GET /health/ready`, no token, 10 s. */
    probeReady: () =>
      data(
        attempt({
          method: 'GET',
          path: '/health/ready',
          schema: HealthReadyView,
          timeoutMs: timeouts.probeMs,
          auth: false,
        }),
      ),
    /** `POST /sessions`: 201 created or 200 existing (also see `data.created`). */
    createSession: () => post('/sessions', SessionView),
    getSession: () => data(get('/session', SessionView)),
    listPatients: () => data(get('/patients', PatientList)),
    getPatient: (patientId: string) => data(get(`/patients/${seg(patientId)}`, PatientDetail)),
    admitPatient: (patientId: string) =>
      data(post(`/patients/${seg(patientId)}/admit`, PatientView)),
    /** `POST /examinations`, 105 s: 200 terminal or 202 `RUNNING` for a repeated clientRequestId. */
    startExamination: (input: { patientId: string; clientRequestId: string }) =>
      post('/examinations', ExaminationView, timeouts.examinationMs, {
        patientId: input.patientId,
        clientRequestId: input.clientRequestId,
      }),
    getExamination: (examinationId: string) =>
      data(get(`/examinations/${seg(examinationId)}`, ExaminationView)),
    /** `POST /examinations/:id/continue`, same limits as an Examination (105 s). */
    continueExamination: (examinationId: string) =>
      data(
        post(
          `/examinations/${seg(examinationId)}/continue`,
          ExaminationView,
          timeouts.examinationMs,
        ),
      ),
    listExaminations: (patientId: string, limit?: number) =>
      data(
        get(
          `/patients/${seg(patientId)}/examinations${limit === undefined ? '' : `?limit=${limit}`}`,
          ExaminationSummaryList,
        ),
      ),
    /** `POST /findings/:id/autopsy`, 25 s. A re-request returns the stored report. */
    requestAutopsy: (findingId: string) =>
      data(post(`/findings/${seg(findingId)}/autopsy`, AutopsyView, timeouts.autopsyMs)),
    getFinding: (findingId: string) => data(get(`/findings/${seg(findingId)}`, FindingDetailView)),
    applyTreatment: (patientId: string) =>
      data(post(`/patients/${seg(patientId)}/treatment`, ApplyTreatmentResponse)),
    resetPatient: (patientId: string) =>
      data(post(`/patients/${seg(patientId)}/reset`, ResetPatientResponse)),
    /** `POST /findings/:id/verify-cure`, 20 s. Each call is a new attempt. */
    verifyCure: (findingId: string) =>
      data(
        post(`/findings/${seg(findingId)}/verify-cure`, VerifyCureResponse, timeouts.verifyCureMs),
      ),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
