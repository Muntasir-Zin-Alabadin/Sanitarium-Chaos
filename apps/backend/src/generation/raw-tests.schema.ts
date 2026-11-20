// Strict schemas for model test output (design 3.7.3; Req 8.10, 8.11, 10.1). The envelope
// is strict; items are parsed one by one so one bad item does not discard the others.
import { TestCategory } from '@sanitarium/contracts';
import { z } from 'zod';

export const RAW_TEST_ITEM_KEYS = [
  'category',
  'name',
  'purpose',
  'securityConcern',
  'payloadJson',
  'aiNote',
] as const;

export const RawTestItem = z
  .object({
    category: TestCategory,
    name: z.string().min(1).max(80),
    purpose: z.string().max(240),
    securityConcern: z.string().max(240),
    payloadJson: z.string().max(4096),
    aiNote: z.string().max(300).optional(),
  })
  .strict();
export type RawTestItem = z.infer<typeof RawTestItem>;

export const RawTests = z.object({ testCases: z.array(z.unknown()).max(20) }).strict();
export type RawTests = z.infer<typeof RawTests>;
