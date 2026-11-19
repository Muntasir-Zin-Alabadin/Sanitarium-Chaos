// Shared constants. Numeric limits are the DEFAULTS from design section 11 and
// requirements Appendix D. The Backend reads the configurable ones from its
// environment schema at startup; these values are the documented defaults.

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const KIB = 1024;

export const DEFAULT_LIMITS = {
  // Sessions and storage
  maxActiveSessions: 200,
  sessionCreationsPerMinute: 10,
  databaseSizeGuardBytes: 800 * KIB * KIB, // 800 MB, 80% of the 1 GB Neon Free storage
  demoLabPatientsPerSession: 3, // fixed, not configurable (Appendix D)

  // Executions
  executionsPerSessionPer24h: 300,
  examinationExecutionReservation: 11, // baseline plus up to 10 TestCases
  verifyCureExecutions: 2, // replay plus valid baseline
  testCasesMin: 8,
  testCasesMax: 10,
  fallbackTestCaseCount: 9,

  // Sizes (bytes unless noted)
  requestBodyMaxBytes: 16 * KIB,
  testCasePayloadMaxBytes: 4 * KIB,
  testCasePayloadMaxDepth: 5,
  testCasePayloadMaxStringLength: 2048,
  testCasePayloadMaxArrayLength: 20,
  oversizedInputLength: 2048, // characters used by OVERSIZED_INPUT tests
  responseBodyMaxBytes: 8 * KIB,
  stackTraceMaxBytes: 4 * KIB,
  aiPromptMaxBytes: 24 * KIB,
  autopsyReportMaxBytes: 16 * KIB,
  idMaxLength: 64,

  // Retention and cleanup
  examinationsRetainedPerPatient: 10,
  resetEventsRetainedPerPatient: 50,
  cleanupIntervalMs: 60 * MINUTE,
  cleanupBatchSize: 100,
  lastActivityThrottleMs: 5 * MINUTE,

  // Global limits
  examinationSlots: 2,
  jobSlots: 2,
  overallRequestsPerMinute: 120, // in memory, best effort, health exempt
  geminiRequestsPerMinute: 5,
  geminiRequestsPerDay: 100,
  geminiMaxOutputTokens: 2048,
  geminiRetries: 0,

  // Timers
  examMaxMs: 90 * SECOND,
  jobMaxMs: 60 * SECOND,
  finalizeGraceMs: 5 * SECOND,
  execReserveMs: 15 * SECOND,
  leaseTtlMs: 120 * SECOND,
  leaseRenewIntervalMs: 30 * SECOND,
  leaseRenewTimeoutMs: 10 * SECOND,
  geminiTimeoutMs: 12 * SECOND,
  autopsyMaxMs: 15 * SECOND,
  retryAfterCapacitySeconds: 30,
  retryAfterReadinessSeconds: 3,
} as const;

/** Frontend request and polling timings (design 4.3.2, 3.10). */
export const FRONTEND_TIMINGS = {
  examinationRequestTimeoutMs: 105 * SECOND,
  autopsyRequestTimeoutMs: 25 * SECOND,
  verifyCureRequestTimeoutMs: 20 * SECOND,
  readinessProbeTimeoutMs: 10 * SECOND,
  defaultRequestTimeoutMs: 15 * SECOND,
  awakeningMaxWaitMs: 120 * SECOND,
  pollingIntervalMs: 1500,
  pollingMaxMs: 150 * SECOND,
} as const;

/** Session token transport and storage (Req 2.1, security rules). */
export const SESSION_TOKEN_HEADER = 'X-Session-Token';
export const SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const SESSION_STORAGE_KEY = 'sanitarium.session.v1';

/** The only HTTP error statuses the API may return (Req 20.5, C-4). */
export const ALLOWED_ERROR_STATUSES = [400, 401, 404, 409, 413, 429, 500, 503] as const;
export type AllowedErrorStatus = (typeof ALLOWED_ERROR_STATUSES)[number];
