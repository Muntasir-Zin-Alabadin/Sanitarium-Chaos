import { z } from 'zod';

/**
 * Turns off Zod's eval-based fast path for this JavaScript realm (task 1.20, CSP).
 *
 * Zod 4 decides at schema construction time (every `z.object(...)`) whether it may compile
 * parsers, by probing `new Function('')`. Under the Frontend's Content-Security-Policy
 * (no 'unsafe-eval') the probe throws and Zod falls back, but the browser still reports a
 * `securitypolicyviolation`. `jitless` skips the probe. Parse results are the same; only
 * the compiled fast path is skipped.
 *
 * The setting must be in place before the first schema of this package is built, so this
 * module applies it as a side effect and `index.ts` imports it first. It applies to every
 * consumer of this package (the Backend too), which keeps browser and server behaviour the
 * same and needs no environment detection.
 */
export function disableZodJit(): void {
  z.config({ jitless: true });
}

disableZodJit();
