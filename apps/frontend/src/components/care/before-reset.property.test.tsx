import fc from 'fast-check';
import type { ExaminationView, FailureClass, VerificationView } from '@sanitarium/contracts';
import { verificationView } from '@/lib/care/__fixtures__/care';
import { isBeforeReset } from '@/lib/care/view-model';
import { completedView } from '@/lib/examination/__fixtures__/examination';
import { EMPTY_FINDING_CARE } from '@/state/store';
import { FindingsList } from '@/components/examination/FindingsList';
import {
  renderMarkup,
  unescapeHtmlText,
} from '@/components/examination/__fixtures__/static-markup';
import { VerifyCurePanel } from './VerifyCurePanel';

// Oracle literals (not imported from the code under test).
const ORACLE_LABEL = 'BEFORE RESET';
const MARKER = 'data-testid="before-reset"';

/** Oracle: the marker belongs exactly to items from an earlier reset epoch (Req 19.5). */
function oracleBeforeReset(itemEpoch: number, currentEpoch: number): boolean {
  return Math.sign(currentEpoch - itemEpoch) === 1;
}

/** Oracle: the snapshot sentence built from the stored snapshot fields (Req 19.6). */
function oracleSnapshotText(s: VerificationView['treatmentSnapshot']): string {
  return `Treatment active for this attempt: ${s.state} (version ${s.version}, reset epoch ${s.resetEpoch})`;
}

/** Oracle: newest attempt by createdAt; on a tie the later one in the list. */
function oracleLatestIndex(attempts: readonly { at: number }[]): number {
  let best = -1;
  attempts.forEach((a, i) => {
    if (best === -1 || a.at >= attempts[best]!.at) best = i;
  });
  return best;
}

const markerCount = (html: string) => html.split(MARKER).length - 1;
const textOf = (html: string) =>
  unescapeHtmlText(html.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();

const CLASSES: readonly FailureClass[] = [
  'VALID_REJECTION',
  'UNEXPECTED_CRASH',
  'IMPROPER_VALIDATION',
  'SUSPICIOUS_ACCEPTANCE',
  'POTENTIAL_SECURITY_ISSUE',
];
const T0 = Date.parse('2026-11-01T00:00:00.000Z');
const T1 = Date.parse('2026-12-31T00:00:00.000Z');

/** Item epochs concentrated around the current epoch (the boundary), plus any epoch. */
const epochNear = (current: number) =>
  fc.oneof(
    { weight: 3, arbitrary: fc.integer({ min: -2, max: 2 }).map((d) => Math.max(0, current + d)) },
    { weight: 1, arbitrary: fc.nat({ max: 12 }) },
  );

const caseArb = fc.nat({ max: 10 }).chain((current) =>
  fc.record({
    current: fc.constant(current),
    pairs: fc.array(fc.tuple(fc.nat({ max: 12 }), epochNear(current)), { maxLength: 5 }),
    examinationEpoch: epochNear(current),
    // One finding per planned TestCase (ordinal i + 1), each field varied independently.
    findings: fc.array(
      fc.record({
        epoch: epochNear(current),
        recordedBeforeReset: fc.boolean(), // decoy: the epochs decide
        failureClass: fc.constantFrom(...CLASSES),
        isPrimary: fc.boolean(),
        status: fc.integer({ min: 200, max: 599 }),
      }),
      { minLength: 1, maxLength: 3 },
    ),
    attempts: fc.array(
      fc.record({
        epoch: epochNear(current),
        result: fc.constantFrom('PASS' as const, 'FAIL' as const),
        state: fc.constantFrom('VULNERABLE' as const, 'TREATED' as const),
        version: fc.nat({ max: 20 }),
        at: fc.integer({ min: T0, max: T1 }),
        recordedBeforeReset: fc.boolean(), // decoy
      }),
      { maxLength: 4 },
    ),
  }),
);

// Feature: sanitarium-chaos, Property 37: "BEFORE RESET" is determined by reset epochs
// **Validates: Requirements 19.5, 19.6**
describe('Property 37: "BEFORE RESET" is determined by reset epochs', () => {
  it('isBeforeReset, FindingsList and VerifyCurePanel mark exactly the items from an earlier epoch and show the stored snapshot', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        // Pure function.
        for (const [item, current] of [...c.pairs, [c.current, c.current] as const]) {
          expect(isBeforeReset(item, current)).toBe(oracleBeforeReset(item, current));
        }
        for (const f of c.findings) {
          expect(isBeforeReset(f.epoch, c.current)).toBe(oracleBeforeReset(f.epoch, c.current));
        }

        // FindingsList: finding i belongs to the TestCase with ordinal i + 1 (render order).
        const base = completedView();
        const tcByOrdinal = [...base.testCases].sort((a, b) => a.ordinal - b.ordinal);
        const template = base.findings[0]!;
        const findings = c.findings.map((f, i) => ({
          ...template,
          id: `c${i}000000-0000-4000-8000-000000000000`,
          testCaseId: tcByOrdinal[i]!.id,
          failureClass: f.failureClass,
          isPrimary: f.isPrimary,
          actual: { ...template.actual, status: f.status },
          resetEpoch: f.epoch,
          beforeReset: f.recordedBeforeReset,
        }));
        const view: ExaminationView = { ...base, resetEpoch: c.examinationEpoch, findings };
        const listHtml = renderMarkup(<FindingsList view={view} currentResetEpoch={c.current} />);
        const items = listHtml.split('data-testid="finding"').slice(1);
        expect(items).toHaveLength(c.findings.length);
        items.forEach((html, i) => {
          const expected = oracleBeforeReset(c.findings[i]!.epoch, c.current);
          expect(markerCount(html)).toBe(expected ? 1 : 0);
          expect(textOf(html).includes(ORACLE_LABEL)).toBe(expected);
        });

        // VerifyCurePanel: the latest attempt detail and every history item.
        const verifications: VerificationView[] = c.attempts.map((a, i) => {
          const v = verificationView(a.result);
          return {
            ...v,
            id: `e${i}000000-0000-4000-8000-000000000000`,
            createdAt: new Date(a.at).toISOString(),
            treatmentSnapshot: { state: a.state, version: a.version, resetEpoch: a.epoch },
            beforeReset: a.recordedBeforeReset,
          };
        });
        const panelHtml = renderMarkup(
          <VerifyCurePanel
            finding={findings[0]!}
            entry={{ ...EMPTY_FINDING_CARE, verifications }}
            currentResetEpoch={c.current}
            testNameById={new Map()}
            onVerify={() => undefined}
          />,
        );
        if (c.attempts.length === 0) {
          expect(markerCount(panelHtml)).toBe(0);
          return;
        }
        const latestStart = panelHtml.indexOf('data-testid="verify-latest"');
        const historyStart = panelHtml.indexOf('data-testid="verify-history"');
        expect(latestStart).toBeGreaterThan(-1);
        expect(historyStart).toBeGreaterThan(latestStart);
        const latestHtml = panelHtml.slice(latestStart, historyStart);
        const latest = c.attempts[oracleLatestIndex(c.attempts)]!;
        const latestExpected = oracleBeforeReset(latest.epoch, c.current);
        expect(markerCount(latestHtml)).toBe(latestExpected ? 1 : 0);
        expect(textOf(latestHtml)).toContain(
          oracleSnapshotText({
            state: latest.state,
            version: latest.version,
            resetEpoch: latest.epoch,
          }),
        );

        // History is newest first: the reverse of the recorded order.
        const historyItems = panelHtml
          .slice(historyStart)
          .split('data-testid="verify-attempt"')
          .slice(1);
        const reversed = [...c.attempts].reverse();
        expect(historyItems).toHaveLength(reversed.length);
        historyItems.forEach((html, i) => {
          const a = reversed[i]!;
          const expected = oracleBeforeReset(a.epoch, c.current);
          expect(markerCount(html)).toBe(expected ? 1 : 0);
          expect(textOf(html)).toContain(
            oracleSnapshotText({ state: a.state, version: a.version, resetEpoch: a.epoch }),
          );
        });
      }),
      { numRuns: 100 },
    );
  });
});
