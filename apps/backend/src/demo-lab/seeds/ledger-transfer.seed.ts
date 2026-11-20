// Patient 2: Ledger/Transfer (design 3.5.6). Synthetic data only: no money moves, no SQL
// runs and no external service is contacted (Req 5.3).
import { DEFAULT_LIMITS } from '@sanitarium/contracts';

import type { SeedDefinitionInput } from '../seed-definition.schema';
import { rejectEveryCategory, stack, validationFailed } from './common';

const baseline = {
  fromAccount: 'SYN-ACC-1001',
  toAccount: 'SYN-ACC-2002',
  amount: 25.5,
  currency: 'USD',
  memo: 'synthetic transfer',
};

const withoutToAccount = {
  fromAccount: baseline.fromAccount,
  amount: baseline.amount,
  currency: baseline.currency,
  memo: baseline.memo,
};

export const LEDGER_TRANSFER_SEED: SeedDefinitionInput = {
  seedKey: 'LEDGER_TRANSFER',
  seedVersion: 1,
  label: 'Ledger/Transfer',
  method: 'POST',
  route: '/demo/ledger/transfer',
  framework: 'NestJS',
  baselinePayload: baseline,
  // `currency` is an ISO currency code, neither a credential nor personal data.
  syntheticFields: ['fromAccount', 'toAccount', 'amount', 'memo'],
  expectedBaseline: {
    status: 201,
    contentType: 'application/json',
    bodyAssertions: [
      { path: 'status', equals: 'POSTED' },
      { path: 'transferId', isType: 'string' },
      { path: 'amount', equals: 25.5 },
    ],
  },
  privilegedKeys: ['fee', 'overrideLimit'],
  primaryVulnerability: {
    id: 'LEDGER-NEGATIVE-AMOUNT',
    title: 'Negative amount reaches the debit step',
    category: 'NEGATIVE_VALUE',
    triggerDescription:
      'A negative numeric amount passes validation and reaches LedgerService.postDebit, which throws on its debit invariant.',
    trigger: { kind: 'negativeNumber', field: 'amount' },
    triggerPayload: { ...baseline, amount: -500 },
    untreated: {
      status: 500,
      body: {
        error: 'INTERNAL_ERROR',
        message: 'Unhandled exception in TransferService.transfer',
      },
      stackTraceTemplate: stack(
        'RangeError: Ledger invariant violated: debit must be positive (got {value})',
        'at LedgerService.postDebit (demo-lab/ledger/ledger.service.ts:63:11)',
        'at TransferService.transfer (demo-lab/ledger/transfer.service.ts:34:9)',
        'at DemoLabRunner.invoke (demo-lab/runner.ts:88:19)',
      ),
    },
    treated: {
      status: 400,
      body: validationFailed('amount', 'amount must be greater than 0'),
      field: 'amount',
    },
  },
  treatment: {
    id: 'TRT-LEDGER-POSITIVE-AMOUNT',
    title: 'Negative amount guard',
    simulatedPatchSummary:
      'Simulated patch: reject a negative amount before the debit step. Resolves only LEDGER-NEGATIVE-AMOUNT; zero is not affected and no developer source file is edited.',
  },
  sourceContext: {
    fileName: 'demo-lab/ledger/transfer.service.ts',
    language: 'typescript',
    before: [
      'async transfer(body: TransferBody): Promise<TransferReceipt> {',
      '  this.assertAccounts(body.fromAccount, body.toAccount);',
      '  // no sign check: a negative amount reaches the debit invariant and throws',
      '  await this.ledger.postDebit(body.fromAccount, body.amount);',
      '  await this.ledger.postCredit(body.toAccount, body.amount);',
      '  return this.receipt(body);',
      '}',
    ].join('\n'),
    after: [
      'async transfer(body: TransferBody): Promise<TransferReceipt> {',
      '  this.assertAccounts(body.fromAccount, body.toAccount);',
      "  if (typeof body.amount === 'number' && body.amount < 0) {",
      "    throw badRequest('amount must be greater than 0');",
      '  }',
      '  await this.ledger.postDebit(body.fromAccount, body.amount);',
      '  await this.ledger.postCredit(body.toAccount, body.amount);',
      '  return this.receipt(body);',
      '}',
    ].join('\n'),
  },
  rules: [
    { kind: 'bodyObject', message: 'body must be a JSON object' },
    { kind: 'maxBodyBytes', maxBytes: 1024 },
    { kind: 'required', field: 'fromAccount', message: 'fromAccount is required' },
    { kind: 'required', field: 'toAccount', message: 'toAccount is required' },
    { kind: 'required', field: 'amount', message: 'amount is required' },
    { kind: 'required', field: 'currency', message: 'currency is required' },
    { kind: 'primaryVulnerability' },
    {
      kind: 'type',
      field: 'fromAccount',
      type: 'string',
      optional: false,
      message: 'fromAccount must be a string',
    },
    {
      kind: 'type',
      field: 'toAccount',
      type: 'string',
      optional: false,
      message: 'toAccount must be a string',
    },
    {
      kind: 'type',
      field: 'currency',
      type: 'string',
      optional: false,
      message: 'currency must be a string',
    },
    {
      kind: 'type',
      field: 'amount',
      type: 'number',
      optional: false,
      message: 'amount must be a number',
    },
    {
      kind: 'type',
      field: 'memo',
      type: 'string',
      optional: true,
      message: 'memo must be a string',
    },
    {
      kind: 'unknownKeys',
      mode: 'reject',
      knownKeys: ['fromAccount', 'toAccount', 'amount', 'currency', 'memo'],
      message: 'property is not allowed',
    },
    {
      kind: 'pattern',
      field: 'fromAccount',
      pattern: '^SYN-ACC-\\d{4}$',
      message: 'fromAccount must look like SYN-ACC-0000',
    },
    {
      kind: 'pattern',
      field: 'toAccount',
      pattern: '^SYN-ACC-\\d{4}$',
      message: 'toAccount must look like SYN-ACC-0000',
    },
    // Deliberate gap: the exclusive minimum 0 is not enforced.
    { kind: 'range', field: 'amount', max: 10000, message: 'amount must be at most 10000' },
    // Deliberate gap: simulated database error text leak. No SQL runs.
    {
      kind: 'leakOnPattern',
      field: 'memo',
      pattern: `['";]|--`,
      detailTemplate: 'unterminated quoted string at or near "{value}" (SQLSTATE 42601)',
    },
    {
      kind: 'success',
      status: 201,
      template: {
        type: 'receipt',
        statusText: 'POSTED',
        idField: 'transferId',
        idPrefix: 'syn-tx-',
        echoFields: ['amount'],
      },
    },
  ],
  contract: rejectEveryCategory(),
  fallbackPayloads: {
    MISSING_REQUIRED: withoutToAccount,
    NULL_VALUE: { ...baseline, toAccount: null },
    TYPE_MISMATCH: { ...baseline, amount: 'twenty' },
    NEGATIVE_VALUE: { ...baseline, amount: -500 },
    BOUNDARY_VALUE: { ...baseline, amount: 0 },
    NESTED_OBJECT: { ...baseline, amount: { value: 10 } },
    OVERSIZED_INPUT: { ...baseline, memo: 'M'.repeat(DEFAULT_LIMITS.oversizedInputLength) },
    MASS_ASSIGNMENT: { ...baseline, fee: 0, overrideLimit: true },
    SQL_CANARY: { ...baseline, memo: "x'; DROP TABLE ledger;--" },
  },
  autopsyTemplate: {
    rootCause:
      'The transfer validates presence and type of amount but not its sign, so a negative amount reaches LedgerService.postDebit, whose invariant throws a RangeError that nothing catches.',
    remediation:
      'Reject a negative amount in the request validation step, before any ledger call, and return a 400 validation error that names the amount field.',
    evidenceHint:
      'Status 500 with a RangeError "debit must be positive" from LedgerService.postDebit for a payload with a negative amount.',
  },
};
