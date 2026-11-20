// Finding request DTOs (design 4.1 rows 12, 13 and 16). The id is a UUID of at most 64
// characters; anything else gives 400 VALIDATION_FAILED.
import { DEFAULT_LIMITS } from '@sanitarium/contracts';
import { IsUUID, MaxLength } from 'class-validator';

export class FindingIdParams {
  @MaxLength(DEFAULT_LIMITS.idMaxLength)
  @IsUUID()
  id!: string;
}
