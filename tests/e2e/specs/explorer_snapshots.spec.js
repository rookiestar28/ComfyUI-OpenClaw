import { expect, test } from '@playwright/test';

import { openBoardPage } from '../fixtures/sidebar_board_fixtures.js';

// Explorer "Snapshots" view (board 16): the saved snapshot list, drawn from GET /checkpoints. The board harness has no
// /checkpoints route (its Explorer fixture says the list is not faked), so every test answers that request itself, with a
// route registered after the harness routes (the later route wins). The answer shape is the real one:
// { ok: true, checkpoints: [ { id, name, description, timestamp (epoch seconds), size_bytes, node_count } ] }, newest first.
// The snapshot time is printed with toLocaleString(), so the context pins the locale and time zone the fixture declares.

const SNAPSHOT_URL = /\/checkpoints(\?.*)?$/;

const utc = (month, day, hour, minute, second) => Date.UTC(2026, month - 1, day, hour, minute, second) / 1000;

// The board's five sample rows (state A), invented content. `time` is what the browser prints for the timestamp in
// en-US / UTC; it is not part of the server answer.
const SAMPLE_ROWS = [
  {
    id: 'ck-1',
    name: 'SDXL portrait, before the detail LoRA',
    description: 'Baseline before trying the detail LoRA at 0.6.',
    timestamp: utc(12, 17, 14, 41, 7),
    size_bytes: 20480,
    node_count: 12,
    time: '12/17/2026, 2:41:07 PM',
  },
  { id: 'ck-2', name: 'Upscale pass 2x', description: '', timestamp: utc(12, 16, 21, 12, 44), size_bytes: 10240, node_count: 7, time: '12/16/2026, 9:12:44 PM' },
  {
    id: 'ck-3',
    name: 'Inpaint mask experiment with three ControlNet units and a regional prompt on the left half',
    description: 'Kept for comparison with the single-unit version. The regional prompt covers the left half only, and the mask was feathered by 12 px before the second pass.',
    timestamp: utc(12, 16, 11, 3, 52),
    size_bytes: 40960,
    node_count: 31,
    time: '12/16/2026, 11:03:52 AM',
  },
  { id: 'ck-4', name: '', description: '', timestamp: utc(12, 15, 20, 41, 7), size_bytes: 8192, node_count: 5, time: '12/15/2026, 8:41:07 PM' },
  { id: 'ck-5', name: 'Model test, juggernautXL v9', description: '', timestamp: utc(12, 14, 18, 27, 19), size_bytes: 6144, node_count: 4, time: '12/14/2026, 6:27:19 PM' },
];
const LIST_BODY = Object.freeze({ ok: true, checkpoints: SAMPLE_ROWS.map(({ time, ...meta }) => meta) });
const EXPECTED_NAMES = SAMPLE_ROWS.map((row) => row.name || 'Untitled Snapshot');
const EXPECTED_TIMES = SAMPLE_ROWS.map((row) => row.time);
const EXPECTED_DESCRIPTIONS = SAMPLE_ROWS.map((row) => row.description).filter(Boolean);

// Answers every GET /checkpoints with `answer(requestNumber)`; other methods (Save Snapshot) fall through to the harness.
// Returns the live request counter so a test can wait for the exact number of requests it caused.
async function answerSnapshots(page, answer) {
  const state = { requests: 0, answered: 0 };
  await page.route(SNAPSHOT_URL, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    state.requests += 1;
    const { status = 200, body } = await answer(state.requests);
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    state.answered += 1;
  });
  return state;
}

async function openExplorer(page) {
  await openBoardPage(page, { fixture: 'explorer' });
  // The inventory is loaded once its status line names the snapshot time (the sibling board spec waits the same way); a row
  // of the long list can sit outside the visible part of its box, so a row is not a reliable "loaded" signal.
  await expect(page.locator('.openclaw-inventory-status')).toContainText('Snapshot:', { timeout: 10000 });
}

const pressKey = (page, name) =>
  page.locator('.openclaw-card .openclaw-segmented').getByRole('button', { name, exact: true }).click();

const snapshotsView = (page) => page.locator('#explorer-view-snapshots');

test.describe('Explorer Snapshots view', () => {
  test.use({ locale: 'en-US', timezoneId: 'UTC' });

  test('draws the saved snapshots in the order the server sends them', async ({ page }) => {
    await answerSnapshots(page, async () => ({ body: LIST_BODY }));
    await openExplorer(page);
    await pressKey(page, 'Snapshots');

    const view = snapshotsView(page);
    const list = view.locator('ul.openclaw-snapshot-list');
    await expect(list.locator('li.openclaw-snapshot-item')).toHaveCount(SAMPLE_ROWS.length);
    await expect(view.locator(':scope > *')).toHaveCount(1);
    await expect(view.locator('.openclaw-snapshot-name')).toHaveText(EXPECTED_NAMES);
    await expect(view.locator('.openclaw-snapshot-time')).toHaveText(EXPECTED_TIMES);
    // A description is drawn only where the snapshot has one.
    await expect(view.locator('.openclaw-snapshot-desc')).toHaveText(EXPECTED_DESCRIPTIONS);
    // The list is read-only and carries neither the size nor the node count of the answer.
    await expect(list.locator('button, a, input, [tabindex], [role]')).toHaveCount(0);
    await expect(view).not.toContainText(/20480|10240|40960|8192|6144/);
    await expect(view).not.toContainText(/\bnodes?\b/i);
    // The well keeps the Inventory view's fixed height and scrolls inside it.
    await expect(list).toHaveCSS('height', '232px');
    await expect(list).toHaveCSS('overflow-y', 'auto');
  });

  test('says "No snapshots saved." for an empty list', async ({ page }) => {
    await answerSnapshots(page, async () => ({ body: { ok: true, checkpoints: [] } }));
    await openExplorer(page);
    await pressKey(page, 'Snapshots');

    const view = snapshotsView(page);
    await expect(view.locator('.openclaw-snapshot-note')).toHaveText('No snapshots saved.');
    await expect(view.locator(':scope > *')).toHaveCount(1);
    await expect(view.locator('li')).toHaveCount(0);
  });

  test('a bare array is not the list: the one key the server sends is read, nothing else', async ({ page }) => {
    await answerSnapshots(page, async () => ({ body: LIST_BODY.checkpoints }));
    await openExplorer(page);
    await pressKey(page, 'Snapshots');

    const view = snapshotsView(page);
    await expect(view.locator('.openclaw-snapshot-note')).toHaveText('No snapshots saved.');
    await expect(view.locator('li')).toHaveCount(0);
  });

  test('shows "Loading..." while the request is open and replaces it with the list', async ({ page }) => {
    let release = () => {};
    const held = new Promise((resolve) => {
      release = resolve;
    });
    const state = await answerSnapshots(page, async () => {
      await held;
      return { body: LIST_BODY };
    });
    await openExplorer(page);
    await pressKey(page, 'Snapshots');

    const view = snapshotsView(page);
    await expect(view.locator('.openclaw-snapshot-note')).toHaveText('Loading...');
    await expect(view.locator(':scope > *')).toHaveCount(1);
    expect(state.answered).toBe(0);

    release();
    await expect(view.locator('li.openclaw-snapshot-item')).toHaveCount(SAMPLE_ROWS.length);
    // The note is replaced, never left beside the list.
    await expect(view.locator('.openclaw-snapshot-note')).toHaveCount(0);
    await expect(view.locator(':scope > *')).toHaveCount(1);
  });

  test('a failed request draws the card banner with the server error as text', async ({ page }) => {
    await answerSnapshots(page, async () => ({ status: 500, body: { ok: false, error: 'HTTP 500' } }));
    await openExplorer(page);
    await pressKey(page, 'Snapshots');

    const view = snapshotsView(page);
    const banner = view.locator('.openclaw-error-box');
    await expect(banner).toHaveCount(1);
    await expect(banner).toHaveAttribute('role', 'alert');
    await expect(banner.locator('.openclaw-error-text')).toHaveText('Failed to load snapshots: HTTP 500');
    await expect(banner.locator('svg')).toHaveCount(1);
    await expect(view.locator(':scope > *')).toHaveCount(1);
    await expect(view.locator('li')).toHaveCount(0);
  });

  test('an error answer without a message names the status of the answer', async ({ page }) => {
    // Through the real API client a failed HTTP answer always carries a text: the server's own message, else the status text
    // of the answer. The fixed word "Unknown error" is reached only by a client answer that has none (the unit tests cover
    // it), so the browser case checks the path a user can reach.
    await answerSnapshots(page, async () => ({ status: 500, body: { ok: false } }));
    await openExplorer(page);
    await pressKey(page, 'Snapshots');

    await expect(snapshotsView(page).locator('.openclaw-error-text')).toHaveText('Failed to load snapshots: Internal Server Error');
    await expect(snapshotsView(page).locator('.openclaw-error-box')).toHaveCount(1);
  });

  test('pressing Snapshots twice leaves one copy of the list, in either order of the answers', async ({ page }) => {
    const gates = [];
    const state = await answerSnapshots(page, async () => {
      await new Promise((resolve) => gates.push(resolve));
      return { body: LIST_BODY };
    });
    await openExplorer(page);
    await pressKey(page, 'Snapshots');
    await pressKey(page, 'Snapshots');
    await expect.poll(() => gates.length).toBe(2);

    // The second request answers first, the first one last: the late answer must replace, not add.
    gates[1]();
    await expect.poll(() => state.answered).toBe(1);
    gates[0]();
    await expect.poll(() => state.answered).toBe(2);

    const view = snapshotsView(page);
    await expect(view.locator('ul.openclaw-snapshot-list')).toHaveCount(1);
    await expect(view.locator('li.openclaw-snapshot-item')).toHaveCount(SAMPLE_ROWS.length);
    await expect(view.locator(':scope > *')).toHaveCount(1);
    await expect(view.locator('.openclaw-snapshot-name')).toHaveText(EXPECTED_NAMES);
  });

  test('going to Inventory and back reloads and still shows one copy', async ({ page }) => {
    const state = await answerSnapshots(page, async () => ({ body: LIST_BODY }));
    await openExplorer(page);
    await pressKey(page, 'Snapshots');
    await expect(snapshotsView(page).locator('li.openclaw-snapshot-item')).toHaveCount(SAMPLE_ROWS.length);
    await pressKey(page, 'Inventory');
    await pressKey(page, 'Snapshots');
    await expect.poll(() => state.answered).toBe(2);

    await expect(snapshotsView(page).locator('li.openclaw-snapshot-item')).toHaveCount(SAMPLE_ROWS.length);
    await expect(snapshotsView(page).locator(':scope > *')).toHaveCount(1);
  });

  test('text from the server is drawn as text: markup in a name, a description or an error is never parsed', async ({ page }) => {
    const hostileName = '<img src=x onerror="window.__snapshotMarkup = 1"> name';
    const hostileDescription = '<b>bold</b><script>window.__snapshotMarkup = 2</script> description';
    const hostileError = '<img src=x onerror="window.__snapshotMarkup = 3"> failure';
    const hostileRow = { id: 'ck-x', name: hostileName, description: hostileDescription, timestamp: utc(12, 17, 9, 0, 0), size_bytes: 1, node_count: 1 };
    await answerSnapshots(page, async (requestNumber) =>
      requestNumber === 1
        ? { body: { ok: true, checkpoints: [hostileRow] } }
        : { status: 500, body: { ok: false, error: hostileError } },
    );
    await openExplorer(page);
    await pressKey(page, 'Snapshots');

    const view = snapshotsView(page);
    await expect(view.locator('.openclaw-snapshot-name')).toHaveText(hostileName);
    await expect(view.locator('.openclaw-snapshot-desc')).toHaveText(hostileDescription);
    await expect(view.locator('img, b, script')).toHaveCount(0);

    // The second press answers with the hostile error: it is shown as text too.
    await pressKey(page, 'Snapshots');
    await expect(view.locator('.openclaw-error-text')).toHaveText(`Failed to load snapshots: ${hostileError}`);
    await expect(view.locator('img, b, script')).toHaveCount(0);
    expect(await page.evaluate(() => window.__snapshotMarkup)).toBeUndefined();
  });
});
