// Examination request DTOs (design 4.1 rows 8 to 11; Req 25.8). Ids are UUIDs of at most
// 64 characters. Unknown body or query fields give 400 UNKNOWN_FIELD; a `url` field gives
// 400 EXTERNAL_NOT_AVAILABLE (inherited from EmptyBodyDto, Req 6.9).
import { DEFAULT_LIMITS } from '@sanitarium/contracts';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Max, MaxLength, Min } from 'class-validator';

import { EmptyBodyDto } from './empty-body.dto';

export class StartExaminationDto extends EmptyBodyDto {
  @MaxLength(DEFAULT_LIMITS.idMaxLength)
  @IsUUID()
  patientId!: string;

  @MaxLength(DEFAULT_LIMITS.idMaxLength)
  @IsUUID()
  clientRequestId!: string;
}

export class ExaminationIdParams {
  @MaxLength(DEFAULT_LIMITS.idMaxLength)
  @IsUUID()
  id!: string;
}

/** Retained Examinations per Patient (design 5.4): the list returns 1 to 10, default 10. */
export const EXAMINATION_LIST_MAX = DEFAULT_LIMITS.examinationsRetainedPerPatient;

export class ListExaminationsQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(EXAMINATION_LIST_MAX)
  limit?: number;
}
