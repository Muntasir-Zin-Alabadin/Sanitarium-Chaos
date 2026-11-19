import type { ValidationError } from '@nestjs/common';
import { GENERIC_MESSAGES } from './api-exception';
import { validationErrorsToException } from './validation';

function error(
  property: string,
  constraints?: Record<string, string>,
  children: ValidationError[] = [],
) {
  return { property, constraints, children } as ValidationError;
}

describe('validationErrorsToException', () => {
  it('reports an unknown field as UNKNOWN_FIELD with the field name', () => {
    const ex = validationErrorsToException([
      error('url', { whitelistValidation: 'property url should not exist' }),
    ]);
    expect(ex.getStatus()).toBe(400);
    expect(ex.body).toEqual({
      code: 'UNKNOWN_FIELD',
      message: GENERIC_MESSAGES.UNKNOWN_FIELD,
      field: 'url',
    });
  });

  it('reports an invalid value as VALIDATION_FAILED with the nested path', () => {
    const ex = validationErrorsToException([
      error('outer', undefined, [error('patientId', { isUuid: 'patientId must be a UUID' })]),
    ]);
    expect(ex.body).toEqual({
      code: 'VALIDATION_FAILED',
      message: GENERIC_MESSAGES.INVALID_FIELD,
      field: 'outer.patientId',
    });
  });

  it('omits the field when there is no offending property', () => {
    expect(validationErrorsToException([]).body).toEqual({
      code: 'VALIDATION_FAILED',
      message: GENERIC_MESSAGES.VALIDATION_FAILED,
    });
  });

  it('caps the field at 200 characters', () => {
    const ex = validationErrorsToException([error('k'.repeat(500), { whitelistValidation: 'x' })]);
    expect(ex.body.field).toHaveLength(200);
  });
});
