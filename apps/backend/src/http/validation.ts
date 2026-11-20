// Global ValidationPipe for HTTP DTOs (design 2.4, 4.1; Req 23.6, 25.8, 6.4).
// Unknown fields give 400 UNKNOWN_FIELD, other invalid input 400 VALIDATION_FAILED, both
// with `field` set to the first offending path. Messages are generic and never echo
// the submitted value.
import { type ArgumentMetadata, ValidationPipe, type ValidationError } from '@nestjs/common';
import { getMetadataStorage } from 'class-validator';
import { ApiException, GENERIC_MESSAGES as M } from './api-exception';

const FIELD_MAX_LENGTH = 200; // ErrorBody.field limit in packages/contracts

interface Offending {
  readonly path: string;
  readonly unknownField: boolean;
}

function firstOffending(errors: readonly ValidationError[], parent: string): Offending | null {
  for (const error of errors) {
    const path = parent === '' ? error.property : `${parent}.${error.property}`;
    const constraints = error.constraints ?? {};
    if (Object.keys(constraints).length > 0) {
      return { path, unknownField: Object.hasOwn(constraints, 'whitelistValidation') };
    }
    const nested = firstOffending(error.children ?? [], path);
    if (nested !== null) return nested;
  }
  return null;
}

/** Constraint name of the "external URL supplied" rule (see dto/empty-body.dto.ts). */
export const EXTERNAL_URL_CONSTRAINT = 'externalNotAvailable';

function findExternalUrl(errors: readonly ValidationError[], parent: string): string | null {
  for (const error of errors) {
    const path = parent === '' ? error.property : `${parent}.${error.property}`;
    if (Object.hasOwn(error.constraints ?? {}, EXTERNAL_URL_CONSTRAINT)) return path;
    const nested = findExternalUrl(error.children ?? [], path);
    if (nested !== null) return nested;
  }
  return null;
}

export function validationErrorsToException(errors: readonly ValidationError[]): ApiException {
  // Req 6.9: a supplied external URL gets its own code, even next to other unknown fields.
  const externalUrl = findExternalUrl(errors, '');
  if (externalUrl !== null) {
    return ApiException.of('EXTERNAL_NOT_AVAILABLE', M.EXTERNAL_NOT_AVAILABLE, {
      field: externalUrl.slice(0, FIELD_MAX_LENGTH),
    });
  }
  const offending = firstOffending(errors, '');
  if (offending === null || offending.path === '') {
    return ApiException.of('VALIDATION_FAILED', M.VALIDATION_FAILED);
  }
  const field = offending.path.slice(0, FIELD_MAX_LENGTH);
  return offending.unknownField
    ? ApiException.of('UNKNOWN_FIELD', M.UNKNOWN_FIELD, { field })
    : ApiException.of('VALIDATION_FAILED', M.INVALID_FIELD, { field });
}

/** Types the ValidationPipe does not validate (no DTO class), so no key check either. */
const NATIVE_TYPES: ReadonlySet<unknown> = new Set([
  String,
  Boolean,
  Number,
  Array,
  Object,
  Buffer,
  Date,
]);

/** Property names declared with class-validator decorators on `metatype` (and its parents). */
function declaredProperties(metatype: abstract new (...args: never[]) => unknown): Set<string> {
  return new Set(
    getMetadataStorage()
      .getTargetValidationMetadatas(metatype, '', true, false)
      .map((m) => m.propertyName),
  );
}

/**
 * ValidationPipe plus an own-key check on the raw body and query. class-transformer does
 * not copy keys such as `__proto__`, `constructor`, `prototype`, `toString` or
 * `hasOwnProperty` onto the DTO instance, so the built-in whitelist never sees them and
 * such a body passed as "empty" (Req 6.4, 25.8; found by Property 19). Any own key that
 * the DTO does not declare is UNKNOWN_FIELD. The built-in validation runs first, so a
 * supplied `url` keeps its EXTERNAL_NOT_AVAILABLE code (Req 6.9).
 */
export class StrictValidationPipe extends ValidationPipe {
  override async transform(value: unknown, metadata: ArgumentMetadata): Promise<unknown> {
    const metatype = metadata.metatype;
    let unknownKey: string | undefined;
    if (
      (metadata.type === 'body' || metadata.type === 'query') &&
      typeof metatype === 'function' &&
      !NATIVE_TYPES.has(metatype) &&
      typeof value === 'object' &&
      value !== null &&
      !Array.isArray(value)
    ) {
      // Read the keys first: the base pipe deletes `__proto__`, `prototype` and
      // `constructor` from the value in place before it validates.
      const declared = declaredProperties(metatype as abstract new (...args: never[]) => unknown);
      unknownKey = Object.keys(value).find((key) => !declared.has(key));
    }
    const transformed: unknown = await super.transform(value, metadata);
    if (unknownKey !== undefined) {
      throw ApiException.of('UNKNOWN_FIELD', M.UNKNOWN_FIELD, {
        field: unknownKey.slice(0, FIELD_MAX_LENGTH),
      });
    }
    return transformed;
  }
}

export function createValidationPipe(): ValidationPipe {
  return new StrictValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    // Do not include target objects or values in errors (they never reach the client
    // anyway, but this keeps them out of memory dumps and logs too).
    validationError: { target: false, value: false },
    exceptionFactory: (errors) => validationErrorsToException(errors),
  });
}
