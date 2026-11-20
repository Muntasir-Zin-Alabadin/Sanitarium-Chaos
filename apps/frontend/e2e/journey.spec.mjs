// P0 journey on the local stack (task 2.33, design 8.3, Req 32.4, 32.5, 32.6, 32.9).
// Backend: no GEMINI_API_KEY (fallback path), EXTERNAL_TESTING_ENABLED=false, Docker
// PostgreSQL. Frontend: the static export from out/. Each Patient runs in its own browser
// context, so each journey gets a fresh Session_Token and Session.
import { expect, test } from '@playwright/test';

const PATIENTS = ['Authentication/Login', 'Ledger/Transfer', 'Profile/Update'];
const MODE = 'CONTROLLED IN-PROCESS SIMULATION';
const FALLBACK = 'DETERMINISTIC FALLBACK';
/** Above the Frontend Examination request timeout (105 s). */
const EXAMINATION_WAIT_MS = 110_000;

const selected = (process.env.E2E_PATIENTS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter((s) => s !== '');
const patients = selected.length === 0 ? PATIENTS : PATIENTS.filter((p) => selected.includes(p));

/** Clicks Begin Examination and waits for the terminal `POST /examinations` response. */
async function runExamination(page) {
  const response = page.waitForResponse(
    (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/examinations',
    { timeout: EXAMINATION_WAIT_MS },
  );
  await page.getByRole('button', { name: 'Begin Examination' }).click();
  const answer = await response;
  expect(answer.status()).toBe(200);
  await expect(page.getByRole('button', { name: 'Begin Examination' })).toBeEnabled();
  return answer.json();
}

for (const label of patients) {
  test(`journey: ${label}`, async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    // The export ships a hash-based CSP meta (task 1.20); the journey must run without
    // a single violation. Init scripts are not subject to the page CSP.
    await page.addInitScript(() => {
      window.__cspViolations = [];
      document.addEventListener('securitypolicyviolation', (event) => {
        window.__cspViolations.push(`${event.effectiveDirective} blocked ${event.blockedURI}`);
      });
    });
    const telemetry = page.getByTestId('telemetry-status');
    const baselineRow = page.locator('[data-testid="result-row"][data-kind="BASELINE"]');
    const testRows = page.locator('[data-testid="result-row"][data-kind="ADVERSARIAL"]');

    await test.step('Admission', async () => {
      await page.goto('/');
      await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveCount(1);
      await expect(page.getByTestId('facility-shell')).toBeVisible({ timeout: 60_000 });
      await expect(page.getByTestId('patient-card')).toHaveCount(3);
      const card = page
        .getByTestId('patient-card')
        .filter({ has: page.getByRole('heading', { name: label, exact: true }) });
      await card.getByRole('button', { name: 'Admit' }).click();
      await expect(page.getByTestId('admitted-patient')).toHaveText(`Admitted patient: ${label}`);
      await expect(telemetry).toHaveText('Telemetry: NO TELEMETRY RECORDED');
    });

    await test.step('Examination: Baseline', async () => {
      await runExamination(page);
      await expect(page.getByTestId('examination-status')).toHaveText('Status: COMPLETED');
      // COMPLETED (not BASELINE_FAILED) means the baseline matched the Expected_Baseline;
      // the status is 2xx (200 or 201 depending on the Patient).
      await expect(baselineRow).toHaveCount(1);
      await expect(baselineRow.getByTestId('result-status')).toHaveText(/^2\d\d$/);
    });

    await test.step('Generate Tests: labeled DETERMINISTIC FALLBACK', async () => {
      await expect(page.getByTestId('generation-source')).toHaveText(`Test source: ${FALLBACK}`);
      await expect(page.getByTestId('fallback-reason')).toHaveText(
        'Fallback reason: not configured',
      );
      await expect(testRows).toHaveCount(9);
      for (const row of await testRows.all()) await expect(row).toContainText(FALLBACK);
    });

    await test.step('Execute: every planned test ran in the labeled mode', async () => {
      await expect(page.getByTestId('result-mode')).toHaveText(Array(10).fill(MODE));
      // Measured latency, never padded with delay; in-process rows say so.
      await expect(page.getByTestId('result-latency')).toHaveText(
        Array(10).fill(/^\d+(\.\d+)? ms \(in-process\)$/),
      );
      await expect(
        page.getByTestId('result-status').filter({ hasText: 'NOT EXECUTED' }),
      ).toHaveCount(0);
    });

    await test.step('Flatline visible as text', async () => {
      await expect(
        page.getByTestId('result-status').filter({ hasText: '(flatline)' }).first(),
      ).toBeVisible();
      await expect(
        page
          .getByTestId('execution-results')
          .getByTestId('class-chip')
          .filter({ hasText: 'UNHANDLED SERVER ERROR OBSERVED' })
          .first(),
      ).toBeVisible();
      await expect(telemetry).toHaveText('Telemetry: FLATLINE RECORDED');
    });

    await test.step('Autopsy', async () => {
      await expect(page.getByTestId('autopsy-panel')).toBeVisible();
      await page.getByRole('button', { name: 'Request Autopsy' }).click();
      await expect(page.getByTestId('autopsy-report')).toBeVisible();
      await expect(page.getByTestId('autopsy-source')).toHaveText(`Autopsy source: ${FALLBACK}`);
      await expect(page.getByTestId('code-compare')).toHaveAttribute('data-exact-patch', 'true');
      await expect(page.getByTestId('code-before')).not.toBeEmpty();
      await expect(page.getByTestId('code-after')).not.toBeEmpty();
    });

    await test.step('Apply Treatment', async () => {
      await page.getByRole('button', { name: 'APPLY RECOMMENDED TREATMENT' }).click();
      await expect(page.getByTestId('treatment-notice')).toContainText('Treatment applied');
      await expect(page.getByTestId('patient-treatment-state')).toContainText('TREATED');
    });

    await test.step('Verify Cure: PASS with before and after', async () => {
      await page.getByRole('button', { name: 'Verify Cure' }).click();
      await expect(page.getByTestId('verify-result')).toContainText('PASS');
      const before = page.getByTestId('evidence-before');
      const replay = page.getByTestId('evidence-replay');
      await expect(before).toContainText('Status 500 (flatline)');
      await expect(replay).toContainText(/Status 4\d\d/);
      await expect(replay).not.toContainText('(flatline)');
      await expect(page.getByTestId('evidence-mode')).toHaveText([MODE, MODE, MODE]);
      await expect(
        page.locator('[data-testid="assertion-row"][data-passed="true"]'),
      ).not.toHaveCount(0);
      await expect(page.locator('[data-testid="assertion-row"][data-passed="false"]')).toHaveCount(
        0,
      );
    });

    await test.step('Recovery', async () => {
      await expect(telemetry).toHaveText('Telemetry: CURE VERIFIED FOR THE TESTED PAYLOAD');
      await expect(page.getByTestId('live-region')).toHaveText(
        'Verify Cure PASS for the tested payload',
      );
    });

    await test.step('Valid baseline still succeeds after treatment', async () => {
      // Recorded by Verify Cure (its baseline replay) ...
      await expect(page.getByTestId('evidence-baseline')).toContainText(/Status 2\d\d/);
      await expect(
        page.getByTestId('assertion-row').filter({ hasText: 'Baseline status' }),
      ).toHaveAttribute('data-passed', 'true');
      // ... and by a new Examination of the treated Patient.
      const view = await runExamination(page);
      expect(view.status).toBe('COMPLETED');
      expect(view.baseline.status).toBeGreaterThanOrEqual(200);
      expect(view.baseline.status).toBeLessThan(300);
      expect(view.baseline.meta.treatmentState).toBe('TREATED');
      await expect(page.getByTestId('examination-status')).toHaveText('Status: COMPLETED');
      await expect(baselineRow.getByTestId('result-status')).toHaveText(/^2\d\d$/);
      await expect(page.getByTestId('patient-treatment-state')).toContainText('TREATED');
    });

    expect(pageErrors).toEqual([]);
    expect(await page.evaluate(() => window.__cspViolations)).toEqual([]);
  });
}
