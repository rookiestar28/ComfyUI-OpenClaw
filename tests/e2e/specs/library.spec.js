import { expect, test } from '@playwright/test';
import { clickTab, mockComfyUiCore, waitForOpenClawReady } from '../utils/helpers.js';

// The product reads these four host variables (openclaw_core.css); the base harness page sets none, so each
// spec sets them itself. One dark set and one light set, defined once here.
const HOST_COLOR_SETS = Object.freeze({
  dark: Object.freeze({
    '--comfy-menu-bg': '#202020',
    '--comfy-input-bg': '#303030',
    '--fg-color': '#eeeeee',
    '--border-color': '#444444',
  }),
  light: Object.freeze({
    '--comfy-menu-bg': '#f3f3f3',
    '--comfy-input-bg': '#ffffff',
    '--fg-color': '#222222',
    '--border-color': '#c9c9c9',
  }),
});

function hexToRgb(hex) {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgb(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255})`;
}

async function applyHostColors(page, colors) {
  const rules = Object.entries(colors)
    .map(([name, value]) => `${name}: ${value};`)
    .join(' ');
  return page.addStyleTag({ content: `:root { ${rules} }` });
}

// Computed fill of every button of one filter group, in DOM order: [[key, background-color], ...].
async function readFilterFills(page, selector, key) {
  return page.locator(selector).evaluateAll(
    (buttons, dataKey) =>
      buttons.map((button) => [button.dataset[dataKey], getComputedStyle(button).backgroundColor]),
    key,
  );
}

const presets = [
  {
    id: 'prompt-1',
    name: 'Portrait Prompt',
    category: 'prompt',
    content: { positive: 'portrait lighting', negative: 'blurry' },
  },
  {
    id: 'params-1',
    name: 'Landscape Params',
    category: 'params',
    content: { params: { width: 1280, height: 720, seed: 99 } },
  },
];

test.describe('Library Tab', () => {
  test.beforeEach(async ({ page }) => {
    await mockComfyUiCore(page);
    await page.addInitScript(() => {
      window.confirm = () => true;
      window.alert = () => {};
    });

    await page.route('**/openclaw/presets**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());

      if (request.method() === 'GET' && /\/presets\/[^/]+$/.test(url.pathname)) {
        const id = decodeURIComponent(url.pathname.split('/').pop());
        const preset = presets.find((item) => item.id === id);
        await route.fulfill({
          status: preset ? 200 : 404,
          contentType: 'application/json',
          body: JSON.stringify(preset || { error: 'not_found' }),
        });
        return;
      }

      if (request.method() === 'GET') {
        const category = url.searchParams.get('category');
        const items = category ? presets.filter((item) => item.category === category) : presets;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(items),
        });
        return;
      }

      if (request.method() === 'POST') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, id: 'new-preset' }),
        });
        return;
      }

      await route.fulfill({ status: 204, body: '' });
    });

    await page.route('**/openclaw/packs**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ packs: [] }),
      });
    });

    await page.goto('test-harness.html');
    await waitForOpenClawReady(page);
  });

  test('loads presets and applies prompt presets into Planner', async ({ page }) => {
    await clickTab(page, 'Library');

    await expect(page.locator('#lib-list .openclaw-list-item')).toHaveCount(2);
    await expect(page.locator('#lib-list')).toContainText('Portrait Prompt');

    await page.locator('#lib-list button[data-action="apply"]').first().click();

    await expect(page.locator('#openclaw-tab-planner')).toHaveClass(/active/);
    await expect(page.locator('#planner-out-pos')).toHaveValue('portrait lighting');
    await expect(page.locator('#planner-out-neg')).toHaveValue('blurry');
  });

  test('filters presets and routes params presets into Variants', async ({ page }) => {
    await clickTab(page, 'Library');

    await page.locator('#lib-search').fill('landscape');
    await expect(page.locator('#lib-list .openclaw-list-item')).toHaveCount(1);
    await expect(page.locator('#lib-list')).toContainText('Landscape Params');

    await page.locator('#lib-list button[data-action="apply"]').click();

    await expect(page.locator('#openclaw-tab-variants')).toHaveClass(/active/);
    await expect(page.locator('#var-base-params')).toHaveValue(/1280/);
    await expect(page.locator('#var-base-params')).toHaveValue(/99/);
  });

  test('shows a deterministic error state when presets fail to load', async ({ page }) => {
    await page.unroute('**/openclaw/presets**');
    await page.route('**/openclaw/presets**', async (route) => {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'preset_list_failed' }),
      });
    });

    await page.evaluate(async () => {
      const { STORAGE_KEYS } = await import('/web/openclaw_compat.js');
      const { tabManager } = await import('/web/openclaw_tabs.js');

      localStorage.removeItem(STORAGE_KEYS.local.activeTab.primary);
      if (STORAGE_KEYS.local.activeTab.legacy) {
        localStorage.removeItem(STORAGE_KEYS.local.activeTab.legacy);
      }

      const libraryTab = tabManager.tabs.find((tab) => tab.id === 'library');
      if (libraryTab) {
        libraryTab.loaded = false;
      }

      const libraryPane = document.querySelector('#openclaw-tab-library');
      if (libraryPane) {
        libraryPane.innerHTML = '';
      }
    });

    await clickTab(page, 'Library');
    const libraryPane = page.locator('#openclaw-tab-library');
    const libraryError = page.locator('#openclaw-tab-library .openclaw-error-box');

    await expect(libraryPane).toHaveClass(/active/);
    await expect(libraryError).toBeVisible({ timeout: 15000 });
    await expect(libraryError).toContainText('preset_list_failed');
  });

  test('host colour sets change the plain filter fill', async ({ page }) => {
    await clickTab(page, 'Library');
    await expect(page.locator('#lib-list .openclaw-list-item')).toHaveCount(2);
    await page.mouse.move(0, 0);

    const plainFills = {};
    for (const [setName, colors] of Object.entries(HOST_COLOR_SETS)) {
      const style = await applyHostColors(page, colors);
      await expect
        .poll(async () => {
          const fills = await readFilterFills(page, '#lib-filter-btns button[data-cat]', 'cat');
          return fills.find(([cat]) => cat === 'prompt')[1];
        })
        .toBe(hexToRgb(colors['--comfy-input-bg']));
      plainFills[setName] = hexToRgb(colors['--comfy-input-bg']);
      await style.evaluate((node) => node.remove());
    }
    expect(plainFills.dark).not.toBe(plainFills.light);
  });

  for (const [setName, colors] of Object.entries(HOST_COLOR_SETS)) {
    test(`marks exactly the selected filter as active under the ${setName} host colours`, async ({ page }) => {
      await applyHostColors(page, colors);
      await clickTab(page, 'Library');
      await expect(page.locator('#lib-list .openclaw-list-item')).toHaveCount(2);

      const selector = '#lib-filter-btns button[data-cat]';
      const categories = ['all', 'prompt', 'params', 'packs'];
      const plain = hexToRgb(colors['--comfy-input-bg']);
      await page.mouse.move(0, 0);

      // Before any click the default filter must already be painted differently: this also proves that the
      // product sheet and the host colours are applied, so a missing sheet cannot pass or fail vacuously.
      await expect
        .poll(async () => (await readFilterFills(page, selector, 'cat'))[0][1])
        .not.toBe(plain);
      const primary = (await readFilterFills(page, selector, 'cat'))[0][1];
      expect(primary).not.toBe(plain);

      const expectOnlyActive = async (active) => {
        await page.mouse.move(0, 0);
        await expect
          .poll(async () => readFilterFills(page, selector, 'cat'), { timeout: 5000 })
          .toEqual(categories.map((cat) => [cat, cat === active ? primary : plain]));
      };

      await expectOnlyActive('all');
      for (const cat of ['prompt', 'params', 'all', 'packs']) {
        await page.locator(`#lib-filter-btns button[data-cat="${cat}"]`).click();
        await expectOnlyActive(cat);

        // Behaviour that must not change: the new-item label follows the Packs filter, and the loaded
        // presets follow the other filters.
        await expect(page.locator('#lib-new-btn')).toHaveText(cat === 'packs' ? 'Import' : '+ New');
        if (cat === 'prompt' || cat === 'params') {
          await expect(page.locator('#lib-list .openclaw-list-item')).toHaveCount(1);
        }
        if (cat === 'all') {
          await expect(page.locator('#lib-list .openclaw-list-item')).toHaveCount(2);
        }
        // A control outside the filter group keeps the plain fill throughout.
        const newBtnFill = await page
          .locator('#lib-new-btn')
          .evaluate((node) => getComputedStyle(node).backgroundColor);
        expect(newBtnFill).toBe(plain);
      }
    });
  }
});
