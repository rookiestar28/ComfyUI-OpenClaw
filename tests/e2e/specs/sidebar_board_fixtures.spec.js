import { expect, test } from '@playwright/test';

import {
  BOARD_FIXTURE_PAGES,
  SAMPLE_PACKS_PAGE,
  SAMPLE_PNG_BASE64,
  SAMPLE_PREFLIGHT_INPUT,
  SAMPLE_REFINER_FORM,
  SAMPLE_REFINER_IMAGE_BASE64,
  buildParameterLabPlan,
  openBoardPage,
} from '../fixtures/sidebar_board_fixtures.js';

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

  // ---- Boards 07-13 (CP0b) ----

  test('refiner fixture holds the running state and then shows the refinement of board 07', async ({ page }) => {
    const { releaseRefiner } = await openBoardPage(page, { fixture: 'refiner-running', holdRefiner: true });
    await page.locator('#refiner-img-upload').setInputFiles({
      name: SAMPLE_REFINER_FORM.fileName,
      mimeType: 'image/png',
      buffer: Buffer.from(SAMPLE_REFINER_IMAGE_BASE64, 'base64'),
    });
    await expect(page.locator('#refiner-img-preview')).toBeVisible();
    await page.locator('#refiner-orig-pos').fill(SAMPLE_REFINER_FORM.positive);
    await page.locator('#refiner-orig-neg').fill(SAMPLE_REFINER_FORM.negative);
    await page.locator('#refiner-issue').fill(SAMPLE_REFINER_FORM.issue);
    await page.locator('#refiner-run-btn').click();
    await expect(page.locator('#refiner-loading')).toBeVisible();
    await expect(page.locator('#refiner-results')).toBeHidden();
    releaseRefiner();
    await expect(page.locator('#refiner-new-pos')).toHaveValue(/warm golden-hour studio lighting/);
    await expect(page.locator('#refiner-new-neg')).toHaveValue(/extra fingers/);
    await expect(page.locator('#refiner-rationale')).toContainText('Warmer key light');
    expect(BOARD_FIXTURE_PAGES.refiner.board).toBe('07 frame A');
  });

  test('variants fixture reports invalid JSON and then lists the seeds of board 08', async ({ page }) => {
    await openBoardPage(page, { fixture: 'variants' });
    await page.locator('#var-base-params').fill('{"width": 1024, "height": 1024, "seed": 0');
    await page.locator('#var-run-btn').click();
    await expect(page.locator('.openclaw-error-box')).toContainText('Base parameters must be valid JSON');
    await page.locator('#var-base-params').fill('{"width": 1024, "height": 1024, "seed": 0}');
    await page.locator('#var-run-btn').click();
    await expect(page.locator('#var-output')).toHaveValue(/"seed": 1/);
    expect(BOARD_FIXTURE_PAGES['variants-output'].board).toBe('08 frame B');
  });

  test('library fixture lists three presets and opens the editor (board 09)', async ({ page }) => {
    await openBoardPage(page, { fixture: 'library' });
    const rows = page.locator('#lib-list .openclaw-list-item');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText('Portrait base');
    await expect(rows.nth(1)).toContainText('params');
    await expect(rows.nth(0).locator('button')).toHaveText(['Edit', 'Del', 'Refine', 'Plan']);

    await rows.nth(0).locator('button[data-action="edit"]').click();
    await expect(page.locator('#lib-editor-title')).toHaveText('Edit Preset');
    await expect(page.locator('#lib-edit-name')).toHaveValue('Portrait base');
    await expect(page.locator('#lib-edit-params-json')).toHaveValue(/portrait of a woman, soft studio lighting/);
    await page.locator('#lib-editor-cancel').click();
    expect(BOARD_FIXTURE_PAGES['library-edit'].board).toBe('09 frame B');
  });

  test('library packs fixture serves the real packs response and activates the Packs filter (board 09 frame C)', async ({ page }) => {
    // Product defect, recorded not pinned: the Library page reads the packs body as a list, the real server
    // answers { ok, packs }, so the page shows "No items found." The fixture serves the real shape; this test
    // asserts only that it was served and that the filter is active, never the list contents.
    let packsResponse = null;
    page.on('response', async (response) => {
      if (/\/packs$/.test(new URL(response.url()).pathname)) packsResponse = await response.json();
    });
    await openBoardPage(page, { fixture: 'library-packs' });
    await page.locator('#lib-filter-btns button[data-cat="packs"]').click();
    await expect(page.locator('#lib-new-btn')).toHaveText('Import');
    await expect(page.locator('#lib-filter-btns button[data-cat="packs"]')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => packsResponse?.ok).toBe(true);
    // The shared packs response lists the three packs of board 11; the Library page renders none of them.
    expect(packsResponse.packs).toHaveLength(SAMPLE_PACKS_PAGE.length);
    expect(BOARD_FIXTURE_PAGES['library-packs'].board).toBe('09 frame C');
  });

  test.describe('explorer fixtures (locale and time zone pinned)', () => {
    // The snapshot time is printed with toLocaleString(), so the browser context must carry the
    // locale and time zone the fixture declares.
    test.use({ locale: 'en-US', timezoneId: 'UTC' });

    test('explorer fixture shows the inventory of board 10 and no snapshot list', async ({ page }) => {
      expect(BOARD_FIXTURE_PAGES.explorer.context).toEqual({ locale: 'en-US', timezoneId: 'UTC' });
      await openBoardPage(page, { fixture: 'explorer' });
      await expect(page.locator('.openclaw-inventory-status')).toContainText('Snapshot: 12/15/2026, 8:41:07 PM');
      await expect(page.getByRole('heading', { name: 'Nodes (1284)' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'checkpoints (12)' })).toBeVisible();
      await expect(page.getByText('...and 1184 more')).toBeVisible();
      await expect(page.getByText('juggernautXL_v9.safetensors')).toBeVisible();
    });

    test('explorer fixture runs the preflight of board 10 frame B', async ({ page }) => {
      await openBoardPage(page, { fixture: 'explorer-preflight' });
      await page.locator('textarea').fill(SAMPLE_PREFLIGHT_INPUT);
      await page.getByRole('button', { name: 'Run Preflight' }).click();
      await expect(page.locator('.openclaw-preflight-results')).toContainText('Issues Detected');
      await expect(page.getByRole('heading', { name: 'Missing Nodes (2)' })).toBeVisible();
      await expect(page.getByText('IPAdapterAdvanced (x1)')).toBeVisible();
      await expect(page.getByText('CLIPTextEncodeSDXL')).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Missing Models (1)' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Inactive Branch Findings Suppressed (1)' })).toBeVisible();
      await expect(page.getByText('12: UpscaleModelLoader')).toBeVisible();
    });
  });

  test('packs fixture lists three installed packs and holds the import (board 11)', async ({ page }) => {
    await openBoardPage(page, { fixture: 'packs' });
    // The installed packs are item blocks inside one list card (board 11), no longer one card each.
    const cards = page.locator('#pack-list .openclaw-pack-item');
    await expect(cards).toHaveCount(3);
    await expect(cards.nth(0)).toContainText('Prompt presets for cel-shaded anime portraits.');
    await expect(cards.nth(2)).toContainText('night-city');
    await expect(cards.nth(2)).toContainText('No description');
    await expect(cards.nth(2)).toContainText('Author: Unknown');
    await expect(cards.nth(1).locator('button')).toHaveText(['Export', 'Uninstall']);
  });

  test('packs importing fixture shows the empty list with the import in flight (board 11 frame B)', async ({ page }) => {
    const { releaseImport, controls } = await openBoardPage(page, { fixture: 'packs-importing' });
    await expect(page.getByText('No packs installed.')).toBeVisible();
    page.on('dialog', (dialog) => dialog.accept());
    await page.locator('#pack-import-input').setInputFiles({
      name: 'sample.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from('PK'),
    });
    await expect(page.locator('#pack-import-btn')).toHaveText('Importing...');
    await expect(page.locator('#pack-import-btn')).toBeDisabled();
    await expect.poll(() => controls.importRequests).toBe(1);
    releaseImport();
    await expect(page.locator('#pack-import-btn')).toHaveText('Import Pack');
  });

  test('model manager fixture shows the catalog, three download tasks and two installations (board 12)', async ({ page }) => {
    // The three lists are item blocks inside list cards (board 12), no longer one card each.
    await openBoardPage(page, { fixture: 'model-manager' });
    const results = page.locator('#mm-search-results .openclaw-mm-item');
    await expect(results).toHaveCount(3);
    await expect(results.nth(0)).toContainText('id=juggernaut-xl-v9 | type=checkpoint | source=civitai');
    await expect(results.nth(0)).toContainText('tags: sdxl, photoreal');
    await expect(results.nth(1)).toContainText('Installed');
    // The missing-contract warning belongs to a catalog row only: neither the complete catalog row nor the installed row warns.
    await expect(results.nth(0).locator('.openclaw-mm-warn')).toHaveCount(0);
    await expect(results.nth(1).locator('.openclaw-mm-warn')).toHaveCount(0);
    await expect(results.nth(2)).toContainText('Missing download contract fields (url/sha256/provenance).');
    await expect(results.nth(2).locator('button')).toBeDisabled();

    const tasks = page.locator('#mm-tasks .openclaw-mm-item');
    await expect(tasks).toHaveCount(3);
    await expect(tasks.nth(0)).toContainText('task=dl_7c21e0 | state=running | progress=42%');
    await expect(tasks.nth(0)).toContainText('bytes=2894069760/6938041600');
    await expect(tasks.nth(0).locator('button')).toHaveText('Cancel');
    await expect(tasks.nth(1).locator('button')).toHaveText('Import');
    await expect(tasks.nth(2)).toContainText('error=sha256_mismatch');

    const installations = page.locator('#mm-installations .openclaw-mm-item');
    await expect(installations).toHaveCount(2);
    await expect(installations.nth(0)).toContainText('path=models/vae/sdxl.vae.safetensors');
    expect(BOARD_FIXTURE_PAGES['model-manager-tasks'].board).toBe('12 frame B');
  });

  test('parameter lab fixture builds the four-run plan of board 13 frame A', async ({ page }) => {
    await openBoardPage(page, { fixture: 'parameter-lab' });
    await buildParameterLabPlan(page);
    await expect(page.locator('#lab-dimension-count')).toHaveText('2 configured');
    await expect(page.locator('.openclaw-lab-plan-header')).toContainText('Experiment: 7f3a9c21');
    await expect(page.locator('.openclaw-lab-plan-header')).toContainText('4 Runs');
    const items = page.locator('.openclaw-lab-run-item');
    await expect(items).toHaveCount(4);
    await expect(items.nth(0)).toContainText('"4.ckpt_name":"juggernautXL_v9.safetensors"');
    await expect(items.locator('.run-status')).toHaveText(['Pending', 'Pending', 'Pending', 'Pending']);
  });

  test('parameter lab queue fixture stops after the first run when the host queue cannot be observed (board 13 frame B)', async ({ page }) => {
    await openBoardPage(page, { fixture: 'parameter-lab-queue' });
    await buildParameterLabPlan(page);
    await page.locator('#lab-run-all').click();
    await expect(page.locator('.openclaw-banner')).toContainText(
      "This ComfyUI frontend's queue cannot be observed; Parameter Lab runs are disabled.",
    );
    await expect(page.locator('.openclaw-lab-run-item .run-status')).toHaveText([
      'Queue Failed',
      'Pending',
      'Pending',
      'Pending',
    ]);
  });
});
