// Global ValidationPipe for HTTP DTOs (design 2.4, 4.1; Req 23.6, 25.8, 6.4).
// Unknown fields give 400 UNKNOWN_FIELD, other invalid input 400 VALIDATION_FAILED, both
// with `field` set to the first offending path. Messages are generic and never echo
// the submitted value.
import { ValidationPipe, type ValidationError } from '@nestjs/common';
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

export function validationErrorsToException(errors: readonly ValidationError[]): ApiException {
  const offending = firstOffending(errors, '');
  if (offending === null || offending.path === '') {
    return ApiException.of('VALIDATION_FAILED', M.VALIDATION_FAILED);
  }
  const field = offending.path.slice(0, FIELD_MAX_LENGTH);
  return offending.unknownField
    ? ApiException.of('UNKNOWN_FIELD', M.UNKNOWN_FIELD, { field })
    : ApiException.of('VALIDATION_FAILED', M.INVALID_FIELD, { field });
}

export function createValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    // Do not include target objects or values in errors (they never reach the client
    // anyway, but this keeps them out of memory dumps and logs too).
    validationError: { target: false, value: false },
    exceptionFactory: (errors) => validationErrorsToException(errors),
  });
}
