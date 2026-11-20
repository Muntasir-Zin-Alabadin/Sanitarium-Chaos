// Patient reads and view assembly (design 4.1 rows 3 to 7; Req 5.1, 6.1, 6.2, 20.1, 20.2).
//
// Every query is scoped by the Session id. A Patient of another Session is reported as
// missing (404), exactly like an unknown id. Views carry only the display fields copied
// from the seed at seeding plus the treatment names from the SeedRegistry; seed rules,
// triggers and payload templates are never exposed. Every view is parsed with its strict
// contracts schema before it leaves, so the response matches what the Frontend parses.
import { Injectable } from '@nestjs/common';
import {
  DEFAULT_LIMITS,
  PatientDetail,
  PatientView,
  SessionView,
  type SeedKey,
} from '@sanitarium/contracts';
import { SeedRegistry } from '../demo-lab/seed-registry';
import { ApiException, GENERIC_MESSAGES as M } from '../http/api-exception';
import { withDbRetry } from '../prisma/db-retry';
import { PrismaService } from '../prisma/prisma.service';
import type { SessionRecord } from '../session/session.service';

const PATIENT_SELECT = {
  id: true,
  seedKey: true,
  label: true,
  method: true,
  route: true,
  framework: true,
  baselinePayload: true,
  expectedBaseline: true,
  sourceContext: true,
  deletedHistoryCount: true,
  treatment: { select: { state: true, version: true, resetEpoch: true } },
} as const;

type PatientRow = {
  id: string;
  seedKey: SeedKey | null;
  label: string;
  method: string;
  route: string;
  framework: string;
  baselinePayload: unknown;
  expectedBaseline: unknown;
  sourceContext: unknown;
  deletedHistoryCount: number;
  treatment: { state: 'VULNERABLE' | 'TREATED'; version: number; resetEpoch: number } | null;
};

@Injectable()
export class PatientViewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seeds: SeedRegistry,
  ) {}

  /** The three Patients of the Session in the fixed seed order. */
  async list(sessionId: string): Promise<PatientView[]> {
    const { rows, latest } = await withDbRetry(async () => {
      const rows: PatientRow[] = await this.prisma.patient.findMany({
        where: { sessionId },
        select: PATIENT_SELECT,
      });
      return { rows, latest: await this.latestExaminations(sessionId) };
    });
    const order = this.seeds.all().map((seed) => seed.seedKey);
    const views = rows
      .slice()
      .sort((a, b) => order.indexOf(a.seedKey as SeedKey) - order.indexOf(b.seedKey as SeedKey))
      .map((row) => this.toView(row, latest.get(row.id)));
    if (views.length !== DEFAULT_LIMITS.demoLabPatientsPerSession) {
      // Req 2.10: never happens with the unique keys; a broken invariant is an internal error.
      throw new Error('session does not hold exactly three Demo_Lab Patients');
    }
    return views;
  }

  /** One Patient of the Session as PatientDetail, or 404 NOT_FOUND. */
  async detail(sessionId: string, patientId: string): Promise<PatientDetail> {
    const row = await this.findRow(sessionId, patientId);
    const latest = await withDbRetry(() => this.latestExamination(sessionId, patientId));
    return PatientDetail.parse({
      ...this.toView(row, latest),
      sourceContext: row.sourceContext,
    });
  }

  /** One Patient of the Session as PatientView, or 404 NOT_FOUND. */
  async view(sessionId: string, patientId: string): Promise<PatientView> {
    const row = await this.findRow(sessionId, patientId);
    const latest = await withDbRetry(() => this.latestExamination(sessionId, patientId));
    return this.toView(row, latest);
  }

  /** `SessionView` for `POST /sessions` and `GET /session`. */
  async sessionView(
    session: SessionRecord,
    created: boolean,
    executionsPerDay: number,
  ): Promise<SessionView> {
    return SessionView.parse({
      sessionId: session.id,
      createdAt: session.createdAt.toISOString(),
      expiresAt: session.expiresAt.toISOString(),
      created,
      patients: await this.list(session.id),
      quota: {
        executionsRemaining: Math.max(0, executionsPerDay - session.executionsUsed),
        windowResetsAt: session.windowResetsAt.toISOString(),
      },
    });
  }

  private async findRow(sessionId: string, patientId: string): Promise<PatientRow> {
    const row: PatientRow | null = await withDbRetry(() =>
      this.prisma.patient.findFirst({
        where: { id: patientId, sessionId },
        select: PATIENT_SELECT,
      }),
    );
    if (row === null) throw ApiException.of('NOT_FOUND', M.NOT_FOUND);
    return row;
  }

  private async latestExamination(
    sessionId: string,
    patientId: string,
  ): Promise<string | undefined> {
    const exam = await this.prisma.examination.findFirst({
      where: { sessionId, patientId },
      orderBy: { startedAt: 'desc' },
      select: { id: true },
    });
    return exam?.id;
  }

  private async latestExaminations(sessionId: string): Promise<Map<string, string>> {
    const exams = await this.prisma.examination.findMany({
      where: { sessionId },
      orderBy: [{ patientId: 'asc' }, { startedAt: 'desc' }],
      distinct: ['patientId'],
      select: { id: true, patientId: true },
    });
    return new Map(exams.map((exam) => [exam.patientId, exam.id]));
  }

  private toView(row: PatientRow, latestExaminationId: string | undefined): PatientView {
    if (row.seedKey === null || row.treatment === null) {
      // P0 has only seeded Patients, each with one TreatmentState (Req 5.10).
      throw new Error('patient row is not a complete Demo_Lab Patient');
    }
    const seed = this.seeds.get(row.seedKey);
    return PatientView.parse({
      id: row.id,
      seedKey: row.seedKey,
      label: row.label,
      method: row.method,
      route: row.route,
      framework: row.framework,
      expectedBaseline: row.expectedBaseline,
      baselinePayload: row.baselinePayload,
      treatment: {
        state: row.treatment.state,
        version: row.treatment.version,
        resetEpoch: row.treatment.resetEpoch,
        treatmentTitle: seed.treatment.title,
        resolves: seed.primaryVulnerability.title,
      },
      ...(latestExaminationId === undefined ? {} : { latestExaminationId }),
      deletedHistoryCount: row.deletedHistoryCount,
    });
  }
}
