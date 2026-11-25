// Public entry point of @sanitarium/cli. Re-exports the pure building blocks so
// they can be imported by other packages or tests.

export { CATEGORIES, type Category } from './categories.js';
export {
  generatePayloads,
  type AdversarialPayload,
  type Body,
  OVERSIZED_LENGTH,
  SQL_CANARY,
} from './payloads.js';
export { classify, classifyBaseline, BASELINE_FAILED, type Classification } from './classify.js';
export {
  parseExamineArgs,
  parseReplayArgs,
  type ReplayOptions,
  validateUrl,
  parseBody,
  parseHeaders,
  ArgError,
  type ExamineOptions,
} from './args.js';
export { sendRequest, REQUEST_TIMEOUT_MS, type FetchLike, type RequestOutcome } from './http.js';
export {
  examine,
  replayMorgue,
  rebaseUrl,
  replayExitCode,
  type ExamineReport,
  type ProbeResult,
  type ExamineDeps,
  type ReplayReport,
  type ReplayResult,
} from './examine.js';
export {
  readMorgue,
  writeMorgue,
  mergeMorgue,
  nodeMorgueFs,
  MORGUE_FILE,
  type MorgueEntry,
  type MorgueFs,
  type MorgueStore,
} from './morgue.js';
export { formatReport, formatReplayReport } from './report.js';
