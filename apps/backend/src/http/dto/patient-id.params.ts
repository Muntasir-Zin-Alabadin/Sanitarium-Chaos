// Path parameters with a Patient id (design 4.1; Req 6.3, 25.8): a UUID of at most 64
// characters, else 400 VALIDATION_FAILED with `field: "patientId"`.
import { DEFAULT_LIMITS } from '@sanitarium/contracts';
import { IsUUID, MaxLength } from 'class-validator';

export class PatientIdParams {
  @MaxLength(DEFAULT_LIMITS.idMaxLength)
  @IsUUID()
  patientId!: string;
}
