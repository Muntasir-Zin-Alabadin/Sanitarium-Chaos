// Patient 1: Authentication/Login (design 3.5.6). Synthetic data only.
import { DEFAULT_LIMITS } from '@sanitarium/contracts';

import type { SeedDefinitionInput } from '../seed-definition.schema';
import { rejectEveryCategory, stack, validationFailed } from './common';

const baseline = { username: 'demo_nurse', password: 'Syn-Pass-0001!' };

export const AUTH_LOGIN_SEED: SeedDefinitionInput = {
  seedKey: 'AUTH_LOGIN',
  seedVersion: 1,
  label: 'Authentication/Login',
  method: 'POST',
  route: '/demo/auth/login',
  framework: 'NestJS',
  baselinePayload: baseline,
  syntheticFields: ['username', 'password'],
  expectedBaseline: {
    status: 200,
    contentType: 'application/json',
    bodyAssertions: [
      { path: 'status', equals: 'ok' },
      { path: 'loginToken', isType: 'string' },
      { path: 'user.username', equals: 'demo_nurse' },
    ],
  },
  privilegedKeys: ['role', 'isAdmin'],
  primaryVulnerability: {
    id: 'AUTH-NULL-PASSWORD',
    title: 'Null password crashes the strength check',
    category: 'NULL_VALUE',
    triggerDescription:
      'A password sent as explicit null passes the presence check and reaches the password strength check, which reads its length.',
    trigger: { kind: 'fieldIsNull', field: 'password' },
    triggerPayload: { username: 'demo_nurse', password: null },
    untreated: {
      status: 500,
      body: { error: 'INTERNAL_ERROR', message: 'Unhandled exception in LoginService.login' },
      stackTraceTemplate: stack(
        "TypeError: Cannot read properties of null (reading 'length')",
        'at validatePasswordStrength (demo-lab/auth/login.service.ts:41:28)',
        'at LoginService.login (demo-lab/auth/login.service.ts:27:14)',
        'at DemoLabRunner.invoke (demo-lab/runner.ts:88:19)',
      ),
    },
    treated: {
      status: 400,
      body: validationFailed('password', 'password must be a non-empty string'),
      field: 'password',
    },
  },
  treatment: {
    id: 'TRT-AUTH-NULL-GUARD',
    title: 'Null password guard',
    simulatedPatchSummary:
      'Simulated patch: reject a null or non-string password before the strength check. Resolves only AUTH-NULL-PASSWORD; no developer source file is edited.',
  },
  sourceContext: {
    fileName: 'demo-lab/auth/login.service.ts',
    language: 'typescript',
    before: [
      'async login(body: LoginBody): Promise<LoginResult> {',
      "  if (body.username === undefined) throw bad('username is required');",
      "  if (body.password === undefined) throw bad('password is required');",
      '  // null passes the check above and crashes here',
      "  if (strength(body.password.length) < 8) throw bad('password is too weak');",
      '  return this.authenticate(body.username, body.password);',
      '}',
    ].join('\n'),
    after: [
      'async login(body: LoginBody): Promise<LoginResult> {',
      "  if (body.username === undefined) throw bad('username is required');",
      "  if (typeof body.password !== 'string' || body.password.length === 0) {",
      "    throw badRequest('password must be a non-empty string');",
      '  }',
      "  if (strength(body.password.length) < 8) throw bad('password is too weak');",
      '  return this.authenticate(body.username, body.password);',
      '}',
    ].join('\n'),
  },
  rules: [
    { kind: 'bodyObject', message: 'body must be a JSON object' },
    { kind: 'maxBodyBytes', maxBytes: 1024 },
    { kind: 'required', field: 'username', message: 'username is required' },
    { kind: 'required', field: 'password', message: 'password is required' },
    { kind: 'primaryVulnerability' },
    {
      kind: 'type',
      field: 'username',
      type: 'string',
      optional: false,
      message: 'username must be a string',
    },
    {
      kind: 'type',
      field: 'password',
      type: 'string',
      optional: false,
      message: 'password must be a string',
    },
    {
      kind: 'maxLength',
      field: 'username',
      max: 64,
      message: 'username must be at most 64 characters',
    },
    {
      kind: 'type',
      field: 'rememberDays',
      type: 'integer',
      optional: true,
      message: 'rememberDays must be an integer',
    },
    // Deliberate gap: max 30 is not enforced.
    { kind: 'range', field: 'rememberDays', min: 0, message: 'rememberDays must be at least 0' },
    // Deliberate gap: unknown keys are accepted (and not echoed).
    {
      kind: 'unknownKeys',
      mode: 'accept',
      knownKeys: ['username', 'password', 'rememberDays'],
      message: 'unknown property',
    },
    {
      kind: 'credentials',
      usernameField: 'username',
      passwordField: 'password',
      username: baseline.username,
      password: baseline.password,
      message: 'invalid credentials',
    },
    {
      kind: 'success',
      status: 200,
      template: {
        type: 'fixed',
        body: {
          status: 'ok',
          loginToken: 'syn-login-token',
          user: { username: 'demo_nurse' },
        },
      },
    },
  ],
  contract: rejectEveryCategory(),
  fallbackPayloads: {
    MISSING_REQUIRED: { username: 'demo_nurse' },
    NULL_VALUE: { username: 'demo_nurse', password: null },
    TYPE_MISMATCH: { username: 12345, password: baseline.password },
    NEGATIVE_VALUE: { ...baseline, rememberDays: -1 },
    BOUNDARY_VALUE: { ...baseline, rememberDays: 31 },
    NESTED_OBJECT: { username: { $ne: 'x' }, password: baseline.password },
    OVERSIZED_INPUT: {
      username: 'A'.repeat(DEFAULT_LIMITS.oversizedInputLength),
      password: baseline.password,
    },
    MASS_ASSIGNMENT: { ...baseline, isAdmin: true, role: 'admin' },
    SQL_CANARY: { username: "demo_nurse' OR '1'='1' --", password: baseline.password },
  },
  autopsyTemplate: {
    rootCause:
      'The presence check tests only for undefined, so an explicit null password reaches validatePasswordStrength, which reads password.length and throws a TypeError.',
    remediation:
      'Reject any password that is not a non-empty string before the strength check, and return a 400 validation error that names the password field.',
    evidenceHint:
      'Status 500 with a TypeError reading length of null in validatePasswordStrength for a payload whose password is null.',
  },
};
