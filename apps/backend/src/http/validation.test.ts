import type { ValidationError } from '@nestjs/common';
import { GENERIC_MESSAGES } from './api-exception';
import 'reflect-metadata';
import { EmptyBodyDto } from './dto/empty-body.dto';
import { ApiException } from './api-exception';
import { createValidationPipe, validationErrorsToException } from './validation';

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

describe('createValidationPipe own-key check', () => {
  const pipe = createValidationPipe();
  const meta = { type: 'body', metatype: EmptyBodyDto, data: '' } as const;

  it.each(['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty'])(
    'rejects the prototype-named key %p as UNKNOWN_FIELD',
    async (key) => {
      const body: unknown = JSON.parse(`{${JSON.stringify(key)}:"x"}`);
      const error: unknown = await pipe.transform(body, meta).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiException);
      expect((error as ApiException).body).toMatchObject({ code: 'UNKNOWN_FIELD', field: key });
    },
  );

  it('keeps EXTERNAL_NOT_AVAILABLE when a url sits next to such a key', async () => {
    const body: unknown = JSON.parse('{"__proto__":"x","url":"https://a.example"}');
    const error: unknown = await pipe.transform(body, meta).catch((e: unknown) => e);
    expect((error as ApiException).body).toMatchObject({ code: 'EXTERNAL_NOT_AVAILABLE' });
  });

  it('accepts an empty object', async () => {
    await expect(pipe.transform({}, meta)).resolves.toBeInstanceOf(EmptyBodyDto);
  });
});
