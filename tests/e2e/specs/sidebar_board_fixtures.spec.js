import { expect, test } from '@playwright/test';

import { BOARD_FIXTURE_PAGES, SAMPLE_PNG_BASE64, openBoardPage } from '../fixtures/sidebar_board_fixtures.js';

// These tests prove the board harness and its fixtures, not the product's look: each fixture page
// must render the sample content the design boards draw, at the boards' 560 px frame width, so that
// a later capture compares like for like. They assert content and geometry only.

test.describe('Sidebar board fixtures', () => {
  for (const width of [312, 373, 560, 800]) {
    test(`the board harness gives the sidebar a host-owned width of ${width}px`, async ({ page }) => {
      await openBoardPage(page, { fixture: 'settings', width });
      const measured = await page.evaluate(() => document.querySelector('.side-bar-panel').getBoundingClientRect().width);
      expect(Math.abs(measured - width)).toBeLessThanOrEqual(2);
    });
  }

  test('settings fixture shows the board 05 sample content', async ({ page }) => {
    await openBoardPage(page, { fixture: 'settings' });
    await expect(page.getByText('System Health')).toBeVisible();
    await expect(page.getByText('3612s')).toBeVisible();
    await expect(page.getByText('Configured', { exact: true })).toBeVisible();
    await expect(page.locator('input[list="openclaw-model-list"]')).toHaveValue('llama3.1:8b');
    await expect(page.locator('.openclaw-version')).toHaveText('v1.3.6');
  });

  test('job monitor fixture shows three tracked jobs with the board 06 states', async ({ page }) => {
    await openBoardPage(page, { fixture: 'jobs' });
    const rows = page.locator('.openclaw-job-row');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText('completed');
    await expect(rows.nth(0).locator('img')).toHaveCount(3);
    await expect(rows.nth(1)).toContainText('pending');
    await expect(rows.nth(2)).toContainText('error');
  });

  test('planner fixture shows the profile list and holds the running state on request', async ({ page }) => {
    const { releasePlanner } = await openBoardPage(page, { fixture: 'planner-running', holdPlanner: true });
    await expect(page.locator('#planner-profile option')).toHaveCount(2);
    await page.locator('#planner-reqs').fill('A portrait in soft studio light, light blue background, film grain.');
    await page.locator('#planner-run-btn').click();
    await expect(page.locator('#planner-loading')).toBeVisible();
    await expect(page.locator('#planner-results')).toBeHidden();
    releasePlanner();
    await expect(page.locator('#planner-out-pos')).toHaveValue(/soft studio lighting/);
    expect(BOARD_FIXTURE_PAGES['planner-running'].board).toBe('04 running');
  });

  test('approvals fixture shows two pending requests as the board 06 list', async ({ page }) => {
    await openBoardPage(page, { fixture: 'approvals' });
    await expect(page.getByText('portrait_sdxl')).toBeVisible();
    await expect(page.getByText('batch_upscale')).toBeVisible();
    // exact: the status filter button "Approved" would otherwise match the substring.
    await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(2);
  });

  test('png info fixture parses a dropped image into the board 03 parameters', async ({ page }) => {
    await openBoardPage(page, { fixture: 'png-info' });
    await page.evaluate((base64) => {
      const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
      const file = new File([bytes], 'sample.png', { type: 'image/png' });
      const transfer = new DataTransfer();
      transfer.items.add(file);
      document.querySelector('#pnginfo-dropzone').dispatchEvent(
        new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }),
      );
    }, SAMPLE_PNG_BASE64);
    await expect(page.locator('#pnginfo-status')).toHaveText('Metadata ready');
    await expect(page.locator('#pnginfo-summary-card')).toContainText('DPM++ 2M Karras');
    await expect(page.locator('#pnginfo-summary-card')).toContainText('1284503371');
  });

  test('alerts fixture seeds two unread notifications that open in the notification panel', async ({ page }) => {
    await openBoardPage(page, { fixture: 'alerts' });
    await page.locator('#openclaw-notification-toggle').click();
    const items = page.locator('#openclaw-notification-panel .openclaw-notification-item');
    await expect(items).toHaveCount(2);
    // Board 03 frame B lists the routes warning first and the LLM failure second. The panel sorts by
    // updated_at, newest first, so the fixture seeds the routes note as the newer one.
    await expect(items.nth(0)).toContainText('routes');
    await expect(items.nth(1)).toContainText('LLM connection failed');
  });
});
