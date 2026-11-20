// Seam for the Session creation limits of task 3.7 (design 3.4 step 2; Req 2.11, 25.3,
// 25.9, 38.21): creation budget (429 `session_creation_rate`), active Session cap (503
// `active_sessions`) and storage guard (503 `storage`).
//
// SessionService.createOrResume calls `check(tx)` inside the create transaction, after
// the global advisory lock and the resume lookup, and before the INSERT. So resume is
// never limited, and the counts are race free. Implementations must use database time
// (`now()`) and throw ApiException to reject. P0 task 1.11 ships the no-op below.
import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';

export const SESSION_CREATION_LIMITS = Symbol.for('sanitarium.SessionCreationLimits');

export interface SessionCreationLimits {
  /** Throws ApiException when a new Session must not be created. Never writes. */
  check(tx: Prisma.TransactionClient): Promise<void>;
}

/** Placeholder until task 3.7: admits every creation. */
@Injectable()
export class NoSessionCreationLimits implements SessionCreationLimits {
  async check(): Promise<void> {
    // Intentionally empty (task 3.7 adds the budget, active cap and storage guard).
  }
}
