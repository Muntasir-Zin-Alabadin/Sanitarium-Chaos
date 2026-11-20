// TreatmentService: Apply Treatment and Reset Patient (design 3.8; Req 17.2, 17.3, 17.6 to
// 17.10, 17.13, 17.14, 19.1 to 19.4, 19.7, 19.8, 25.5).
//
// - One transaction per operation. It first locks the Patient's `treatment_state` row with
//   `SELECT ... FOR UPDATE`, the same lock the Examination RUNNING insert and continue take,
//   so concurrent apply, reset and Examination starts serialize on one row (Req 17.9).
// - A RUNNING Examination of the Patient that still holds an unexpired lease gives 409
//   EXAMINATION_IN_PROGRESS (Req 17.14, 19.8). An orphan does not block.
// - Apply is idempotent: an already TREATED Patient is reported with `alreadyApplied` and
//   nothing changes (Req 17.7). Reset of a VULNERABLE Patient changes nothing and records no
//   ResetEvent (Req 19.7, amendment A-11).
// - An effective change increments `version`; an effective reset also increments
//   `reset_epoch`, writes one ResetEvent and prunes ResetEvents above the retained limit
//   (oldest first). History rows (Examinations, findings, reports, attempts) are never
//   touched (Req 19.2).
// - Treatment is a simulated patch: it changes only the Treatment_State that the single
//   `primaryVulnerability` rule reads. No source file is edited.
import { Injectable } from '@nestjs/common';
import {
  ApplyTreatmentResponse,
  DEFAULT_LIMITS,
  ResetPatientResponse,
  type SeedKey,
  type TreatmentKind,
  type TreatmentView,
} from '@sanitarium/contracts';

import { SeedRegistry } from '../demo-lab/seed-registry';
import type { Prisma } from '../generated/prisma/client';
import { ApiException, GENERIC_MESSAGES as M } from '../http/api-exception';
import { TX_OPTIONS } from '../prisma/create-prisma-client';
import { withDbRetry } from '../prisma/db-retry';
import { PrismaService } from '../prisma/prisma.service';

/** ResetEvents kept per Patient (Appendix D, Req 25.5). */
export const RESET_EVENTS_RETAINED = DEFAULT_LIMITS.resetEventsRetainedPerPatient;

interface LockedTreatment {
  readonly state: TreatmentKind;
  readonly version: number;
  readonly resetEpoch: number;
  readonly seedKey: SeedKey;
}

interface TreatmentRow {
  state: TreatmentKind;
  version: number;
  reset_epoch: number;
}

@Injectable()
export class TreatmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seeds: SeedRegistry,
  ) {}

  /** `POST /patients/:patientId/treatment`. */
  async apply(sessionId: string, patientId: string): Promise<ApplyTreatmentResponse> {
    return withDbRetry((attempt) =>
      this.prisma.$transaction(async (tx) => {
        const locked = await this.lockForChange(tx, sessionId, patientId);
        const seed = this.seeds.get(locked.seedKey);
        if (locked.state === 'TREATED') {
          return ApplyTreatmentResponse.parse({
            alreadyApplied: true,
            treatment: this.view(locked.seedKey, locked),
          });
        }
        attempt.markWrite();
        const rows = await tx.$queryRaw<TreatmentRow[]>`
          UPDATE treatment_state
          SET state = 'TREATED'::treatment_kind, version = version + 1,
              treatment_id = ${seed.treatment.id}, updated_at = now()
          WHERE patient_id = ${patientId}::uuid AND session_id = ${sessionId}::uuid
          RETURNING state::text AS state, version, reset_epoch`;
        return ApplyTreatmentResponse.parse({
          alreadyApplied: false,
          treatment: this.view(locked.seedKey, toTreatment(rows[0])),
        });
      }, TX_OPTIONS),
    );
  }

  /** `POST /patients/:patientId/reset`. */
  async reset(sessionId: string, patientId: string): Promise<ResetPatientResponse> {
    return withDbRetry((attempt) =>
      this.prisma.$transaction(async (tx) => {
        const locked = await this.lockForChange(tx, sessionId, patientId);
        if (locked.state === 'VULNERABLE') {
          return ResetPatientResponse.parse({
            alreadyInitial: true,
            treatment: this.view(locked.seedKey, locked),
          });
        }
        attempt.markWrite();
        const event = await tx.resetEvent.create({
          data: {
            sessionId,
            patientId,
            previousState: locked.state,
            previousVersion: locked.version,
            previousResetEpoch: locked.resetEpoch,
          },
          select: {
            id: true,
            createdAt: true,
            previousState: true,
            previousVersion: true,
            previousResetEpoch: true,
          },
        });
        const rows = await tx.$queryRaw<TreatmentRow[]>`
          UPDATE treatment_state
          SET state = 'VULNERABLE'::treatment_kind, version = version + 1,
              reset_epoch = reset_epoch + 1, treatment_id = NULL, updated_at = now()
          WHERE patient_id = ${patientId}::uuid AND session_id = ${sessionId}::uuid
          RETURNING state::text AS state, version, reset_epoch`;
        // Req 25.5: keep the newest RESET_EVENTS_RETAINED events of this Patient.
        await tx.$executeRaw`
          DELETE FROM reset_event WHERE id IN (
            SELECT id FROM reset_event
            WHERE patient_id = ${patientId}::uuid AND session_id = ${sessionId}::uuid
            ORDER BY created_at DESC, id DESC
            OFFSET ${RESET_EVENTS_RETAINED})`;
        return ResetPatientResponse.parse({
          alreadyInitial: false,
          treatment: this.view(locked.seedKey, toTreatment(rows[0])),
          resetEvent: { ...event, createdAt: event.createdAt.toISOString() },
        });
      }, TX_OPTIONS),
    );
  }

  /**
   * Locks the Treatment_State row of a Patient of this Session (404 otherwise), rejects a
   * non-Demo_Lab Patient (400 NOT_APPLICABLE, Req 17.10) and a running Examination (409).
   */
  private async lockForChange(
    tx: Prisma.TransactionClient,
    sessionId: string,
    patientId: string,
  ): Promise<LockedTreatment> {
    const rows = await tx.$queryRaw<
      { state: TreatmentKind; version: number; reset_epoch: number; seed_key: SeedKey | null }[]
    >`
      SELECT t.state::text AS state, t.version, t.reset_epoch, p.seed_key::text AS seed_key
      FROM treatment_state t JOIN patient p ON p.id = t.patient_id
      WHERE t.patient_id = ${patientId}::uuid AND t.session_id = ${sessionId}::uuid
        AND p.session_id = ${sessionId}::uuid
      FOR UPDATE OF t`;
    const row = rows[0];
    if (row === undefined) throw ApiException.of('NOT_FOUND', M.NOT_FOUND);
    if (row.seed_key === null) {
      throw ApiException.of('NOT_APPLICABLE', M.TREATMENT_NOT_APPLICABLE);
    }
    // In progress means RUNNING and still holding an unexpired Examination lease (design
    // 3.8). An orphan (lease missing or expired by database time) does not block; reads and
    // the next Examination start mark it INTERRUPTED.
    const running = await tx.$queryRaw<{ id: string }[]>`
      SELECT e.id::text AS id FROM examination e
      WHERE e.patient_id = ${patientId}::uuid AND e.session_id = ${sessionId}::uuid
        AND e.status = 'RUNNING'
        AND EXISTS (SELECT 1 FROM lease l WHERE l.id = e.lease_id AND l.expires_at > now())
      LIMIT 1`;
    if (running.length > 0) {
      throw ApiException.of('EXAMINATION_IN_PROGRESS', M.EXAMINATION_IN_PROGRESS);
    }
    return {
      state: row.state,
      version: row.version,
      resetEpoch: row.reset_epoch,
      seedKey: row.seed_key,
    };
  }

  private view(
    seedKey: SeedKey,
    t: { state: TreatmentKind; version: number; resetEpoch: number },
  ): TreatmentView {
    const seed = this.seeds.get(seedKey);
    return {
      state: t.state,
      version: t.version,
      resetEpoch: t.resetEpoch,
      treatmentTitle: seed.treatment.title,
      resolves: seed.primaryVulnerability.title,
    };
  }
}

function toTreatment(row: TreatmentRow | undefined): {
  state: TreatmentKind;
  version: number;
  resetEpoch: number;
} {
  // The row is locked by this transaction, so the UPDATE always returns it.
  if (row === undefined) throw new Error('locked treatment_state row disappeared');
  return { state: row.state, version: row.version, resetEpoch: row.reset_epoch };
}
