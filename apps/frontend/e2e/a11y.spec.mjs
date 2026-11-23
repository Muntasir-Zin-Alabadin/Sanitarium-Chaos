// Accessibility scans (task 5.11, design 4.3.6, 4.3.9.4, Req 28.1, 28.2, 28.4, 28.8, 28.9,
// 28.10, 27.4, 32.4). One Ledger/Transfer journey driven by keyboard only (Tab plus Enter or
// Space) through the four Decay_Stages; every stage gets an axe scan with color-contrast at
// 360 px and 1920 px, the exactly-one-aria-live check and a horizontal-overflow check.
// Fallback path only (no Gemini key). The AI-labeled surfaces (task 4.11) are scanned by the
// export gate against its synthetic Backend (gate/check-export.mjs, checkAiSurfaces).
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const LABEL = 'Ledger/Transfer';
const EXAMINATION_WAIT_MS = 110_000;
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
/** Longer than the 2 s DARK crossfade plus its 2.5 s cleanup fallback. */
const SETTLE_MS = 2_700;

// Test-only override (task 5.11): holds the DIMMING flicker at its declared low level, the
// darker end of the 0.5 Hz cycle, so the scan sees the tightest contrast of that stage.
const DIMMING_LOW_CSS = `
[data-decay-stage='DIMMING'].sc-room, [data-decay-stage='DIMMING'] .sc-room {
  animation: none !important; background-color: var(--sc-room-low) !important; }
[data-decay-stage='DIMMING'] .sc-casing {
  animation: none !important; background-color: var(--sc-casing-low) !important; }
[data-decay-stage='DIMMING'] .sc-paper {
  animation: none !important; background-color: var(--sc-paper-low) !important; }
`;

/**
 * Live regions of the page. `app` counts the light DOM (everything the app renders).
 * `shadowHosts` names the hosts of live regions inside shadow roots: the only one allowed is
 * Next.js's built-in `next-route-announcer` (an empty `role="alert"` that the App Router
 * always mounts for client navigations and that has no opt-out); any other host fails.
 */
async function liveRegions(page) {
  return page.evaluate(() => {
    const selector = '[aria-live], [role="alert"], [role="status"], [role="log"]';
    const shadowHosts = [...document.querySelectorAll('*')]
      .filter((el) => el.shadowRoot?.querySelector(selector))
      .map((el) => el.localName);
    return {
      live: document.querySelectorAll('[aria-live]').length,
      polite: document.querySelectorAll('[aria-live="polite"]').length,
      alertOrStatus: document.querySelectorAll('[role="alert"], [role="status"]').length,
      shadowHosts,
    };
  });
}

const ONE_LIVE_REGION = {
  live: 1,
  polite: 1,
  alertOrStatus: 0,
  shadowHosts: ['next-route-announcer'],
};

/** Presses Tab until `target` holds the focus; fails after `max` presses. */
async function tabTo(page, target, max = 250) {
  for (let i = 0; i < max; i += 1) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error('focus never reached the target with Tab');
}

/** Focuses `target` with Tab and activates it with `key`. */
async function press(page, target, key = 'Enter') {
  await tabTo(page, target);
  await page.keyboard.press(key);
}

/** Activates the step key by keyboard and waits for the terminal Examination response. */
async function examineByKeyboard(page, target) {
  const response = page.waitForResponse(
    (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/examinations',
    { timeout: EXAMINATION_WAIT_MS },
  );
  await press(page, target);
  expect((await response).status()).toBe(200);
  await expect(page.getByTestId('step-in-progress')).toHaveCount(0);
}

/** WCAG 2.x A and AA axe rules, color-contrast included; violations listed by node. */
async function expectAxeClean(page, where) {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const summary = violations.map((v) => ({
    where,
    id: v.id,
    nodes: v.nodes.map((n) => `${n.target.join(' ')}: ${n.failureSummary}`),
  }));
  expect(summary).toEqual([]);
}

/** axe scan, the single live region and no horizontal scroll, at 360 px and 1920 px. */
async function scanStage(page, stage) {
  await expect(page.getByTestId('patient-workspace').getByTestId('stage-text')).toHaveText(
    `ROOM CONDITION: ${stage}`,
  );
  await page.waitForTimeout(SETTLE_MS);
  await expect(page.locator('.sc-darkening')).toHaveCount(0);
  for (const width of [360, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await liveRegions(page)).toEqual(ONE_LIVE_REGION);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBe(0);
    await expectAxeClean(page, `${stage} at ${width} px`);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

test('axe clean in every Decay_Stage, journey by keyboard only', async ({ page }) => {
  const stepKey = page.getByTestId('step-primary-key');
  const workspace = page.getByTestId('patient-workspace');
  await page.goto('/');
  await expect(page.getByTestId('facility-shell')).toBeVisible({ timeout: 60_000 });
  await page.addStyleTag({ content: DIMMING_LOW_CSS });

  await test.step('Sound_Toggle by keyboard', async () => {
    const toggle = page.getByRole('button', { name: 'MONITOR SOUND' });
    await press(page, toggle, 'Space');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await press(page, toggle, 'Enter');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  });

  await test.step('Ward and idle Room (STERILE)', async () => {
    expect(await liveRegions(page)).toEqual(ONE_LIVE_REGION);
    await expectAxeClean(page, 'STERILE ward');
    const card = page
      .getByTestId('patient-card')
      .filter({ has: page.getByRole('heading', { name: LABEL, exact: true }) });
    await press(page, card.getByRole('button', { name: 'OPEN ROOM' }));
    await expect(page.getByTestId('admitted-patient')).toHaveText(`Admitted patient: ${LABEL}`);
    await scanStage(page, 'STERILE');
  });

  await test.step('Flatline (DARK) with Show details and the cut-line surfaces', async () => {
    await examineByKeyboard(page, stepKey);
    await expect(stepKey).toHaveText('PERFORM AUTOPSY');
    const details = page.getByTestId('show-details');
    await press(page, details);
    await expect(details).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('execution-results')).toBeVisible();
    // Cut-line surfaces kept (Watcher, forensic whispers) are on the scanned page.
    // The Watcher sits outside the content flow (right gutter or sticky header).
    await expect(page.getByTestId('watcher')).toBeVisible();
    await expect(workspace.getByTestId('forensic-whispers')).toBeVisible();
    await scanStage(page, 'DARK');
  });

  await test.step('Autopsy, treatment and Verify Cure by step keys (STAINED)', async () => {
    await press(page, stepKey);
    await expect(page.getByTestId('autopsy-report')).toBeVisible();
    await expect(stepKey).toHaveText('APPLY RECOMMENDED TREATMENT');
    await press(page, stepKey);
    await expect(page.getByTestId('patient-treatment-state')).toContainText('TREATED');
    await expect(stepKey).toHaveText('VERIFY CURE');
    await press(page, stepKey);
    await expect(page.getByTestId('verify-result')).toContainText('PASS');
    await expect(page.getByTestId('journey-step-text')).toHaveText('Step 7 of 7: Recovered');
    await scanStage(page, 'STAINED');
  });

  await test.step('New Examination of the treated Patient (DIMMING, low level)', async () => {
    // The treated Patient still records two non-primary anomalies and no flatline (design
    // 3.5.6), and the new Examination has no Verify Cure yet: ADVERSE, so DIMMING.
    await examineByKeyboard(page, page.getByTestId('step-new-examination'));
    await expect(page.getByTestId('telemetry-status')).toHaveText('Telemetry: ANOMALIES RECORDED');
    await scanStage(page, 'DIMMING');
  });

  await test.step('Reset by keyboard through the confirm dialog', async () => {
    await press(page, page.getByTestId('reset-button'));
    const dialog = page.getByTestId('reset-dialog');
    await expect(dialog).toBeVisible();
    // Wait for the MUI fade-in: a half-transparent dialog would be scanned mid-transition.
    await expect(dialog.locator('.MuiDialog-paper')).toHaveCSS('opacity', '1');
    await expect(dialog.locator('.MuiBackdrop-root')).toHaveCSS('opacity', '1');
    await expectAxeClean(page, 'DIMMING dialog');
    await press(page, dialog.getByRole('button', { name: 'Confirm reset' }));
    await expect(workspace.getByTestId('stage-text')).toHaveText('ROOM CONDITION: STERILE');
  });
});
