// Finding reads (design 4.1 row 13; Req 14.4, 18.6, 19.5, 19.6, 20.1, 20.2).
//
// Scoped by the Session id: a finding of another Session is 404, exactly like an unknown id.
// The view lists the finding's Verify Cure attempts, oldest first, and is parsed with its
// strict contracts schema before it leaves the Backend.
import { Injectable } from '@nestjs/common';
import { FindingDetailView } from '@sanitarium/contracts';

import { ApiException, GENERIC_MESSAGES as M } from '../http/api-exception';
import { withDbRetry } from '../prisma/db-retry';
import { PrismaService } from '../prisma/prisma.service';
import { VerificationViewService } from '../verification/verification-view.service';
import { toFindingView } from './finding-view.mapper';

@Injectable()
export class FindingViewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly verifications: VerificationViewService,
  ) {}

  async view(sessionId: string, findingId: string): Promise<FindingDetailView> {
    const data = await withDbRetry(async () => {
      const finding = await this.prisma.finding.findFirst({
        where: { id: findingId, sessionId },
        include: { autopsyReport: true },
      });
      if (finding === null) return null;
      const treatment = await this.prisma.treatmentState.findFirst({
        where: { patientId: finding.patientId, sessionId },
        select: { resetEpoch: true },
      });
      return { finding, treatment };
    });
    if (data === null) throw ApiException.of('NOT_FOUND', M.NOT_FOUND);
    const { finding, treatment } = data;
    return FindingDetailView.parse({
      ...toFindingView(finding, treatment?.resetEpoch ?? finding.resetEpoch),
      verifications: await this.verifications.forFinding(sessionId, finding.id),
    });
  }
}
