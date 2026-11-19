import type { ExecutionMode } from './enums';

// Label map for the recorded Execution_Mode (design 3.5.1, Req 37.3, 37.4).
// The label depends only on the recorded value, never on configuration.

export const EXECUTION_MODE_LABELS: Readonly<Record<ExecutionMode, string>> = {
  DIRECT_SERVICE_INVOCATION: 'CONTROLLED IN-PROCESS SIMULATION',
  IN_PROCESS_HTTP_INJECTION: 'IN-PROCESS HTTP INJECTION (NO NETWORK)',
  EXTERNAL_HTTP: 'EXTERNAL HTTP REQUEST',
};

/** Shown for a missing or unknown mode; makes no simulation or network claim. */
export const UNKNOWN_EXECUTION_MODE_LABEL = 'EXECUTION MODE UNKNOWN';

export function labelForExecutionMode(mode?: string | null): string {
  if (typeof mode === 'string' && Object.hasOwn(EXECUTION_MODE_LABELS, mode)) {
    return EXECUTION_MODE_LABELS[mode as ExecutionMode];
  }
  return UNKNOWN_EXECUTION_MODE_LABEL;
}
