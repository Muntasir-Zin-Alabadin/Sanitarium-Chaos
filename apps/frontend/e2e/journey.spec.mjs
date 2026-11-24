// P0 journey on the local stack (task 2.33, updated for the clarity layout in task 5.19;
// design 8.3, 4.3.9, Req 32.4, 32.5, 32.6, 32.9, 27.21, 27.23, 27.36).
// Backend: no GEMINI_API_KEY (fallback path), EXTERNAL_TESTING_ENABLED=false, Docker
// PostgreSQL. Frontend: the static export from out/. Each Patient runs in its own browser
// context, so each journey gets a fresh Session_Token and Session.
import { expect, test } from '@playwright/test';

const PATIENTS = ['Authentication/Login', 'Ledger/Transfer', 'Profile/Update'];
/** Step-3 label per seed (Req 27.22): Profile/Update's primary weakness is not a crash. */
const STEP3 = {
  'Authentication/Login': 'Crash found',
  'Ledger/Transfer': 'Crash found',
  'Profile/Update': 'Finding recorded',
};
const MODE = 'CONTROLLED IN-PROCESS SIMULATION';
const FALLBACK = 'DETERMINISTIC FALLBACK';
/** Above the Frontend Examination request timeout (105 s). */
const EXAMINATION_WAIT_MS = 110_000;

/** Top offsets (px) of the three admission cards' mini EKGs. */
async function cardEkgTops(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="patient-card"] [data-testid="bedside-ekg"]')].map(
      (el) => el.getBoundingClientRect().top,
    ),
  );
}

/** Left and right gutters (px) of an element against the viewport's client width. */
async function gutters(locator) {
  return locator.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return { left: box.left, right: document.documentElement.clientWidth - box.right };
  });
}

const selected = (process.env.E2E_PATIENTS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter((s) => s !== '');
const patients = selected.length === 0 ? PATIENTS : PATIENTS.filter((p) => selected.includes(p));

/** Clicks `key` and waits for the terminal `POST /examinations` response. */
async function runExamination(page, key) {
  const response = page.waitForResponse(
    (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/examinations',
    { timeout: EXAMINATION_WAIT_MS },
  );
  await key.click();
  const answer = await response;
  expect(answer.status()).toBe(200);
  await expect(page.getByTestId('step-in-progress')).toHaveCount(0);
  return answer.json();
}

// Sound_Toggle (task 5.36, design 4.3.7, Req 27.30, 27.32): visible on the Awakening_Screen
// and its pressed state survives a reload (sanitarium.sound.v1).
test('Sound_Toggle: visible while awakening, state survives a reload', async ({ page }) => {
  // Hold the readiness probe so the Awakening_Screen stays on screen until released.
  let release = () => undefined;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  await page.route(
    (url) => url.pathname === '/health/ready',
    async (route) => {
      await held;
      await route.continue();
    },
  );
  const toggle = page.getByRole('button', { name: 'MONITOR SOUND' });
  await page.goto('/');
  await expect(page.getByTestId('awakening-screen')).toBeVisible();
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('sound-lamp')).toHaveText('ON');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('sound-lamp')).toHaveText('OFF');
  release();
  await expect(page.getByTestId('facility-shell')).toBeVisible({ timeout: 60_000 });

  await page.reload();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('sound-lamp')).toHaveText('OFF');
  expect(await page.evaluate(() => window.localStorage.getItem('sanitarium.sound.v1'))).toBe('off');
});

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
    const stepText = page.getByTestId('journey-step-text');
    const stepKey = page.getByTestId('step-primary-key');
    const baselineRow = page.locator('[data-testid="result-row"][data-kind="BASELINE"]');
    const testRows = page.locator('[data-testid="result-row"][data-kind="ADVERSARIAL"]');
    const workspace = page.getByTestId('patient-workspace');
    const roomStage = workspace.getByTestId('stage-text');
    const wardStage = page.getByTestId('ward-scope').getByTestId('stage-text');
    const roomEkg = workspace.locator('[data-testid="bedside-ekg"][data-variant="large"]');
    const card = page
      .getByTestId('patient-card')
      .filter({ has: page.getByRole('heading', { name: label, exact: true }) });

    await test.step('Admission', async () => {
      await page.goto('/');
      await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveCount(1);
      await expect(page.getByTestId('facility-shell')).toBeVisible({ timeout: 60_000 });
      await expect(page.getByTestId('patient-card')).toHaveCount(3);
      await expect(stepText).toHaveText('Step 1 of 7: Admit');
      await card.getByRole('button', { name: 'OPEN ROOM' }).click();
      await expect(page.getByTestId('admitted-patient')).toHaveText(`Admitted patient: ${label}`);
      await expect(telemetry).toHaveText('Telemetry: NO TELEMETRY RECORDED');
      // Bedside EKG (design 4.3.5.1): no trace and the leads text while IDLE.
      await expect(roomEkg.getByTestId('ekg-leads')).toHaveText('LEADS NOT CONNECTED');
      await expect(roomEkg.getByTestId('ekg-trace')).toHaveCount(0);
      await expect(card.getByTestId('bedside-ekg')).toHaveAttribute('data-variant', 'mini');
      await expect(stepText).toHaveText('Step 1 of 7: Admit');
      await expect(stepKey).toHaveText('START EXAMINATION');
      await expect(roomStage).toHaveText('ROOM CONDITION: STERILE');
      await expect(wardStage).toHaveText('WARD CONDITION: STERILE');
    });

    await test.step('Examination: Baseline', async () => {
      await runExamination(page, stepKey);
      await expect(page.getByTestId('examination-status')).toHaveText('Status: COMPLETED');
      await expect(page.getByTestId('results-overview')).toBeVisible();
      await expect(page.getByTestId('primary-chart')).toBeVisible();
      // Every column and label is behind Show details.
      await expect(page.getByTestId('execution-results')).toHaveCount(0);
      await page.getByTestId('show-details').click();
      await expect(page.getByTestId('show-details')).toHaveAttribute('aria-expanded', 'true');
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
      await expect(page.getByTestId('overview-source')).toHaveText(
        `${FALLBACK} (reason: not configured)`,
      );
      await expect(testRows).toHaveCount(9);
      for (const row of await testRows.all()) await expect(row).toContainText(FALLBACK);
    });

    await test.step('Execute: every planned test ran in the labeled mode', async () => {
      await expect(page.getByTestId('overview-mode')).toHaveText([MODE]);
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
      await expect(roomEkg.getByTestId('ekg-no-pulse')).toHaveText('NO PULSE');
      await expect(roomEkg.getByTestId('ekg-leads')).toHaveCount(0);
      await expect(card.getByTestId('ekg-no-pulse')).toHaveText('NO PULSE');
      await expect(stepText).toHaveText(`Step 3 of 7: ${STEP3[label]}`);
      await expect(stepKey).toHaveText('PERFORM AUTOPSY');
      // Decay (design 4.3.8): the Room and the ward go DARK; tag and stamps are text.
      await expect(roomStage).toHaveText('ROOM CONDITION: DARK');
      await expect(wardStage).toHaveText('WARD CONDITION: DARK');
      await expect(card.getByTestId('toe-tag')).toHaveText('FLATLINE RECORDED');
      await expect(workspace.getByTestId('patient-chart').getByTestId('stamp')).toHaveText(
        'FLATLINE RECORDED',
      );
      await expect(page.getByTestId('primary-chart').getByTestId('stamp')).toHaveCount(1);
      await expect(card.getByTestId('card-header-band').getByTestId('stamp')).toHaveText(
        'FLATLINE RECORDED',
      );
    });

    await test.step('Admission cards stay aligned with one Patient FLATLINE', async () => {
      const viewport = page.viewportSize();
      for (const width of [1024, 1280, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        const tops = await cardEkgTops(page);
        expect(tops).toHaveLength(3);
        expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(2);
        // Equal card heights; the toe tag hangs outside the card box.
        const heights = await page
          .getByTestId('patient-card')
          .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
        expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1);
        const cardBox = await card.boundingBox();
        const tagBox = await card.getByTestId('toe-tag').boundingBox();
        expect(tagBox.x).toBeGreaterThanOrEqual(cardBox.x + cardBox.width - 0.5);
      }
      if (viewport !== null) await page.setViewportSize(viewport);
    });

    await test.step('Autopsy', async () => {
      // Results come first in the guided column; the care sections are locked until they apply.
      await expect(page.getByTestId('verify-locked')).toHaveText(
        'Verify Cure unlocks after a treatment is applied.',
      );
      await expect(page.getByTestId('short-card-verify')).toHaveCount(0);
      await expect(page.getByTestId('primary-autopsy-key')).toHaveText('PERFORM AUTOPSY');
      await stepKey.click();
      // The report opens inline under the primary chart; its heading takes the focus.
      const drawer = page.getByTestId('autopsy-drawer');
      await expect(drawer).toHaveCount(1);
      await expect(drawer.getByTestId('autopsy-panel')).toBeVisible();
      const heading = drawer.getByTestId('autopsy-heading');
      await expect(heading).toBeFocused();
      await expect(heading).toBeInViewport();
      await expect(page.getByTestId('primary-autopsy-key')).toHaveText('CLOSE AUTOPSY');
      await expect(page.getByTestId('primary-autopsy-key')).toHaveAttribute(
        'aria-expanded',
        'true',
      );
      await expect(page.getByTestId('autopsy-panel')).toBeVisible();
      await expect(page.getByTestId('autopsy-report')).toBeVisible();
      await expect(page.getByTestId('autopsy-source')).toHaveText(`Autopsy source: ${FALLBACK}`);
      await expect(page.getByTestId('code-compare')).toHaveAttribute('data-exact-patch', 'true');
      await expect(page.getByTestId('code-before')).not.toBeEmpty();
      await expect(page.getByTestId('code-after')).not.toBeEmpty();
      await expect(stepText).toHaveText('Step 4 of 7: Autopsy');
    });

    await test.step('Apply Treatment', async () => {
      await expect(stepKey).toHaveText('APPLY RECOMMENDED TREATMENT');
      await expect(page.getByRole('button', { name: 'APPLY RECOMMENDED TREATMENT' })).toHaveCount(
        1,
      );
      await stepKey.click();
      await expect(page.getByTestId('treatment-notice')).toContainText('Treatment applied');
      await expect(page.getByTestId('patient-treatment-state')).toContainText('TREATED');
      await expect(stepText).toHaveText('Step 5 of 7: Treat');
    });

    await test.step('Verify Cure: PASS with before and after', async () => {
      await expect(stepKey).toHaveText('VERIFY CURE');
      await stepKey.click();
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
      await expect(stepText).toHaveText('Step 7 of 7: Recovered');
      await expect(page.getByTestId('reset-button')).toHaveAttribute('data-key', 'primary');
      await expect(page.getByTestId('live-region')).toHaveText(
        'Verify Cure PASS for the tested payload',
      );
      await expect(roomStage).toHaveText('ROOM CONDITION: STAINED');
      await expect(workspace.getByTestId('stage-note')).toHaveText('RECORDED HISTORY IS PRESERVED');
      await expect(card.getByTestId('toe-tag')).toHaveCount(0);
      await expect(workspace.getByTestId('patient-chart').getByTestId('stamp')).toHaveCount(0);
    });

    await test.step('Valid baseline still succeeds after treatment', async () => {
      // Recorded by Verify Cure (its baseline replay) ...
      await expect(page.getByTestId('evidence-baseline')).toContainText(/Status 2\d\d/);
      await expect(
        page.getByTestId('assertion-row').filter({ hasText: 'Baseline status' }),
      ).toHaveAttribute('data-passed', 'true');
      // ... and by a new Examination of the treated Patient (secondary key on step 7).
      const view = await runExamination(page, page.getByTestId('step-new-examination'));
      expect(view.status).toBe('COMPLETED');
      expect(view.baseline.status).toBeGreaterThanOrEqual(200);
      expect(view.baseline.status).toBeLessThan(300);
      expect(view.baseline.meta.treatmentState).toBe('TREATED');
      await expect(page.getByTestId('examination-status')).toHaveText('Status: COMPLETED');
      await expect(baselineRow.getByTestId('result-status')).toHaveText(/^2\d\d$/);
      await expect(page.getByTestId('patient-treatment-state')).toContainText('TREATED');
    });

    await test.step('Reset: STERILE with the history note', async () => {
      await page.getByTestId('reset-button').click();
      await page.getByTestId('reset-dialog').getByRole('button', { name: 'Confirm reset' }).click();
      await expect(page.getByTestId('patient-treatment-state')).toContainText('VULNERABLE');
      await expect(roomStage).toHaveText('ROOM CONDITION: STERILE');
      await expect(workspace.getByTestId('stage-note')).toHaveText(
        'RESET RECORDED. HISTORY WAS PRESERVED',
      );
      await expect(roomEkg.getByTestId('ekg-leads')).toHaveText('LEADS NOT CONNECTED');
      await expect(roomEkg.getByTestId('ekg-no-pulse')).toHaveCount(0);
      await expect(wardStage).toHaveText('WARD CONDITION: STERILE');
    });

    expect(pageErrors).toEqual([]);
    expect(await page.evaluate(() => window.__cspViolations)).toEqual([]);
  });
}

// Keyboard, focus and layout (task 5.5, design 4.3.5, 4.3.9, Req 27.4, 27.25, 27.27, 28.4).
// Every control below is reached with Tab and operated with Enter or Space only.
const FOCUS_RING = {
  outlineStyle: 'solid',
  outlineWidth: '2px',
  outlineColor: 'rgb(47, 95, 208)',
  outlineOffset: '2px',
};

/** Presses Tab until `target` holds the focus; fails after `max` presses. */
async function tabTo(page, target, max = 250) {
  for (let i = 0; i < max; i += 1) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error('focus never reached the target with Tab');
}

async function focusRingOf(target) {
  return target.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      outlineStyle: s.outlineStyle,
      outlineWidth: s.outlineWidth,
      outlineColor: s.outlineColor,
      outlineOffset: s.outlineOffset,
    };
  });
}

/** Horizontal overflow of the page and any clipped Status_Area notice, in px. */
async function layoutOverflow(page) {
  return page.evaluate(() => {
    const root = document.documentElement;
    const clipped = [...document.querySelectorAll('[data-testid="status-area"] li *')].filter(
      (el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1,
    ).length;
    return { page: root.scrollWidth - root.clientWidth, clippedNotices: clipped };
  });
}

test('keyboard, focus ring and layout from 360 px to 1920 px', async ({ page }) => {
  const label = 'Ledger/Transfer';
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/');
  await expect(page.getByTestId('facility-shell')).toBeVisible({ timeout: 60_000 });

  await test.step('Sound_Toggle by keyboard', async () => {
    const toggle = page.getByRole('button', { name: 'MONITOR SOUND' });
    await tabTo(page, toggle);
    expect(await focusRingOf(toggle)).toEqual(FOCUS_RING);
    await page.keyboard.press('Space');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  });

  await test.step('Admission and Examination by keyboard', async () => {
    const card = page
      .getByTestId('patient-card')
      .filter({ has: page.getByRole('heading', { name: label, exact: true }) });
    const open = card.getByRole('button', { name: 'OPEN ROOM' });
    await tabTo(page, open);
    expect(await focusRingOf(open)).toEqual(FOCUS_RING);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('admitted-patient')).toHaveText(`Admitted patient: ${label}`);

    const stepKey = page.getByTestId('step-primary-key');
    await tabTo(page, stepKey);
    expect(await focusRingOf(stepKey)).toEqual(FOCUS_RING);
    const response = page.waitForResponse(
      (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/examinations',
      { timeout: EXAMINATION_WAIT_MS },
    );
    await page.keyboard.press('Enter');
    expect((await response).status()).toBe(200);
    await expect(page.getByTestId('telemetry-status')).toHaveText('Telemetry: FLATLINE RECORDED');
    // The result is shown where the user is: focus moves to the Results heading.
    await expect(stepKey).toHaveText('PERFORM AUTOPSY');
    await expect(page.getByTestId('results-heading')).toBeFocused();
    await expect(page.getByTestId('results-heading')).toBeInViewport();
  });

  await test.step('Folded rejections and Show details by keyboard (DARK room)', async () => {
    const rejections = page.getByTestId('rejections-toggle');
    if ((await rejections.count()) > 0) {
      await tabTo(page, rejections);
      expect(await focusRingOf(rejections)).toEqual(FOCUS_RING);
      await page.keyboard.press('Space');
      await expect(rejections).toHaveAttribute('aria-expanded', 'true');
    }
    const details = page.getByTestId('show-details');
    await tabTo(page, details);
    expect(await focusRingOf(details)).toEqual(FOCUS_RING);
    await page.keyboard.press('Enter');
    await expect(details).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('execution-results')).toBeVisible();
    // Chart paper: the primary body box is a keyboard stop with the same ring.
    const body = page.getByTestId('primary-body');
    if ((await body.count()) > 0) {
      await tabTo(page, body);
      expect(await focusRingOf(body)).toEqual(FOCUS_RING);
    }
  });

  await test.step('Layout from 360 px to 1920 px: no scroll, centered column, Watcher', async () => {
    const shell = page.getByTestId('facility-shell');
    const roomContent = page.locator('[data-room-content]');
    const watcher = page.getByTestId('watcher');
    for (const width of [360, 600, 1024, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(page.getByTestId('patient-workspace')).toBeVisible();
      expect(await layoutOverflow(page)).toEqual({ page: 0, clippedNotices: 0 });
      // Main content column centered: equal left and right gutters (within 4 px).
      for (const column of [shell, roomContent]) {
        const g = await gutters(column);
        expect(Math.abs(g.left - g.right)).toBeLessThanOrEqual(4);
      }
      // The Watcher never sits in the content column.
      await expect(watcher).toHaveCount(1);
      await expect(watcher).toBeVisible();
      const placement = await page
        .getByTestId('watcher-dock')
        .getAttribute('data-watcher-placement');
      if (placement === 'header') {
        await expect(page.getByTestId('facility-header').getByTestId('watcher')).toBeVisible();
      } else {
        const eye = await watcher.boundingBox();
        const column = await shell.boundingBox();
        expect(eye.x).toBeGreaterThanOrEqual(column.x + column.width);
      }
      expect(placement).toBe(width >= 1360 ? 'gutter' : 'header');
    }
  });
});
