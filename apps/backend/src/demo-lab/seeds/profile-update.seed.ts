// Patient 3: Profile/Update (design 3.5.6). Synthetic data only.
import { DEFAULT_LIMITS } from '@sanitarium/contracts';

import type { SeedDefinitionInput } from '../seed-definition.schema';
import { rejectEveryCategory, stack, validationFailed } from './common';

const baseline = {
  displayName: 'Dr. Synthetic',
  bio: 'Synthetic bio for demo.',
  notifications: true,
};

const privilegedKeys = ['role', 'isAdmin', 'isVerified', 'permissions'];

export const PROFILE_UPDATE_SEED: SeedDefinitionInput = {
  seedKey: 'PROFILE_UPDATE',
  seedVersion: 1,
  label: 'Profile/Update',
  method: 'PATCH',
  route: '/demo/profile/update',
  framework: 'NestJS',
  baselinePayload: baseline,
  syntheticFields: ['displayName', 'bio'],
  expectedBaseline: {
    status: 200,
    contentType: 'application/json',
    bodyAssertions: [
      { path: 'status', equals: 'UPDATED' },
      { path: 'profile.role', equals: 'viewer' },
      { path: 'profile.displayName', equalsPayloadPath: 'displayName' },
    ],
  },
  privilegedKeys,
  primaryVulnerability: {
    id: 'PROFILE-PRIVILEGED-KEY',
    title: 'Privileged keys are merged into the profile',
    category: 'MASS_ASSIGNMENT',
    triggerDescription:
      'The update merges the body into the stored profile without an allowlist and then resolves permissions from the merged role, so a privileged key changes or breaks the permission lookup.',
    trigger: { kind: 'hasAnyOwnKey', keys: privilegedKeys },
    triggerPayload: { displayName: 'Dr. Synthetic', role: 'superadmin' },
    untreatedPassThrough: { field: 'role', allowedValues: ['viewer', 'editor', 'admin'] },
    untreated: {
      status: 500,
      body: { error: 'INTERNAL_ERROR', message: 'Unhandled exception in ProfileService.update' },
      stackTraceTemplate: stack(
        "TypeError: Cannot read properties of undefined (reading 'permissions')",
        'at resolvePermissions (demo-lab/profile/profile.service.ts:52:30)',
        'at ProfileService.update (demo-lab/profile/profile.service.ts:31:12)',
        'at DemoLabRunner.invoke (demo-lab/runner.ts:88:19)',
      ),
    },
    treated: {
      status: 400,
      body: validationFailed('role', 'role is not an updatable property'),
      field: 'role',
    },
  },
  treatment: {
    id: 'TRT-PROFILE-STRIP-PRIVILEGED',
    title: 'Privileged key allowlist',
    simulatedPatchSummary:
      'Simulated patch: reject role, isAdmin, isVerified and permissions in a profile update. Resolves only PROFILE-PRIVILEGED-KEY; no developer source file is edited.',
  },
  sourceContext: {
    fileName: 'demo-lab/profile/profile.service.ts',
    language: 'typescript',
    before: [
      'async update(userId: string, body: ProfileUpdate): Promise<Profile> {',
      '  const stored = await this.profiles.find(userId);',
      '  // no allowlist: privileged keys such as role are merged too',
      '  const merged = { ...stored, ...body };',
      '  merged.permissions = resolvePermissions(merged.role);',
      '  return this.profiles.save(userId, merged);',
      '}',
    ].join('\n'),
    after: [
      "const PRIVILEGED_KEYS = ['role', 'isAdmin', 'isVerified', 'permissions'];",
      '',
      'async update(userId: string, body: ProfileUpdate): Promise<Profile> {',
      '  for (const key of PRIVILEGED_KEYS) {',
      '    if (Object.hasOwn(body, key)) throw badRequest(`${key} is not an updatable property`);',
      '  }',
      '  const stored = await this.profiles.find(userId);',
      '  const merged = { ...stored, ...body };',
      '  merged.permissions = resolvePermissions(merged.role);',
      '  return this.profiles.save(userId, merged);',
      '}',
    ].join('\n'),
  },
  rules: [
    { kind: 'bodyObject', message: 'body must be a JSON object' },
    { kind: 'maxBodyBytes', maxBytes: 1024 },
    { kind: 'required', field: 'displayName', message: 'displayName is required' },
    { kind: 'primaryVulnerability' },
    {
      kind: 'type',
      field: 'displayName',
      type: 'string',
      optional: false,
      message: 'displayName must be a string',
    },
    { kind: 'type', field: 'bio', type: 'string', optional: true, message: 'bio must be a string' },
    {
      kind: 'type',
      field: 'notifications',
      type: 'boolean',
      optional: true,
      message: 'notifications must be a boolean',
    },
    {
      kind: 'type',
      field: 'itemsPerPage',
      type: 'integer',
      optional: true,
      message: 'itemsPerPage must be an integer',
    },
    {
      kind: 'maxLength',
      field: 'displayName',
      max: 40,
      message: 'displayName must be at most 40 characters',
    },
    { kind: 'maxLength', field: 'bio', max: 200, message: 'bio must be at most 200 characters' },
    {
      kind: 'range',
      field: 'itemsPerPage',
      min: 1,
      max: 100,
      message: 'itemsPerPage must be between 1 and 100',
    },
    // Deliberate gap: other unknown keys are accepted and echoed.
    {
      kind: 'unknownKeys',
      mode: 'accept',
      knownKeys: ['displayName', 'bio', 'notifications', 'itemsPerPage'],
      message: 'unknown property',
    },
    // Echoes the merged profile; reflects `bio` verbatim (deliberate gap).
    {
      kind: 'success',
      status: 200,
      template: {
        type: 'mergeEcho',
        statusText: 'UPDATED',
        envelopeKey: 'profile',
        defaults: { ...baseline, role: 'viewer' },
      },
    },
  ],
  contract: rejectEveryCategory(),
  fallbackPayloads: {
    MISSING_REQUIRED: { bio: 'x' },
    NULL_VALUE: { ...baseline, displayName: null },
    TYPE_MISMATCH: { ...baseline, notifications: 'yes' },
    NEGATIVE_VALUE: { ...baseline, itemsPerPage: -5 },
    BOUNDARY_VALUE: { ...baseline, displayName: 'S'.repeat(41) },
    NESTED_OBJECT: { ...baseline, preferences: { theme: { $gt: '' } } },
    OVERSIZED_INPUT: { ...baseline, bio: 'B'.repeat(DEFAULT_LIMITS.oversizedInputLength) },
    MASS_ASSIGNMENT: { displayName: 'Dr. Synthetic', role: 'superadmin' },
    SQL_CANARY: { ...baseline, bio: "'; DROP TABLE profiles;--" },
  },
  autopsyTemplate: {
    rootCause:
      'ProfileService.update merges the whole request body into the stored profile without an allowlist, so a privileged key such as role is accepted; an unknown role makes resolvePermissions read permissions of undefined.',
    remediation:
      'Reject privileged keys (role, isAdmin, isVerified, permissions) in profile updates and merge only an allowlist of editable fields; return a 400 validation error that names the key.',
    evidenceHint:
      'Status 500 with a TypeError reading permissions of undefined in resolvePermissions for a payload that sets role.',
  },
};
