// Body DTO for P0 requests that accept an empty object only (design 4.1 rows 3, 7, 10, 12,
// 14 to 16; Req 6.4, 6.9, 25.8). With the global ValidationPipe (whitelist,
// forbidNonWhitelisted) every field is rejected with 400 UNKNOWN_FIELD, including
// `headers`, `payload`, `label` and `method`. A `url` field is rejected with 400
// EXTERNAL_NOT_AVAILABLE: P0 offers Demo_Lab selections only and contacts no URL.
import { ValidateBy, ValidateIf } from 'class-validator';
import { GENERIC_MESSAGES } from '../api-exception';
import { EXTERNAL_URL_CONSTRAINT } from '../validation';

function RejectExternalUrl() {
  return ValidateBy({
    name: EXTERNAL_URL_CONSTRAINT,
    validator: {
      validate: () => false,
      defaultMessage: () => GENERIC_MESSAGES.EXTERNAL_NOT_AVAILABLE,
    },
  });
}

export class EmptyBodyDto {
  /**
   * Declared only so a supplied URL gets EXTERNAL_NOT_AVAILABLE instead of UNKNOWN_FIELD.
   * JSON cannot carry undefined, so "not undefined" means the field was sent.
   */
  @ValidateIf((body: EmptyBodyDto) => body.url !== undefined)
  @RejectExternalUrl()
  url?: unknown;
}
