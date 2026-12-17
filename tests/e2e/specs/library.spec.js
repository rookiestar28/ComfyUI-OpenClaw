import { expect, test } from '@playwright/test';
import { clickTab, mockComfyUiCore, waitForOpenClawReady } from '../utils/helpers.js';

// The host colour sets below choose the sidebar's light or dark theme (the resolver reads --comfy-menu-bg); the
// sidebar's controls take their colours from its own tokens, not from the other host variables. The base harness
// page sets none, so each spec sets them itself. One dark set and one light set, defined once here.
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

// A host changes its palette by changing an html or body attribute (a class or the style); the sidebar re-resolves
// its light or dark theme on that change. The spec makes the same kind of change after it adds the colours.
let paletteChanges = 0;
async function applyHostColors(page, colors) {
  const rules = Object.entries(colors)
    .map(([name, value]) => `${name}: ${value};`)
    .join(' ');
  const style = await page.addStyleTag({ content: `:root { ${rules} }` });
  paletteChanges += 1;
  await page.evaluate((count) => document.documentElement.setAttribute('data-host-palette', String(count)), paletteChanges);
  return style;
}

// The full face of a shared button variant in the sidebar's resolved theme (background image and colour), read
// from a probe that takes its face from the token the stylesheet defines. The spec compares whole faces, never only
// the background colour: a face is a gradient image over a transparent colour, so a colour-only read would see every
// button as equal.
async function tokenFace(page, name) {
  return page.evaluate((token) => {
    const container = document.querySelector('.openclaw-sidebar-container');
    const probe = document.createElement('div');
    probe.style.background = `var(--openclaw-${token})`;
    container.appendChild(probe);
    const style = getComputedStyle(probe);
    const face = `${style.backgroundImage} | ${style.backgroundColor}`;
    probe.remove();
    return face;
  }, name);
}

// Computed face of every button of one filter group, in DOM order: [[key, 'background-image | background-color'], ...].
async function readFilterFills(page, selector, key) {
  return page.locator(selector).evaluateAll(
    (buttons, dataKey) =>
      buttons.map((button) => {
        const style = getComputedStyle(button);
        return [button.dataset[dataKey], `${style.backgroundImage} | ${style.backgroundColor}`];
      }),
    key,
  );
}

async function faceOf(locator) {
  return locator.evaluate((node) => {
    const style = getComputedStyle(node);
    return `${style.backgroundImage} | ${style.backgroundColor}`;
  });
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
        body: JSON.stringify({ ok: true, packs: [] }),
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

  test('lists the installed packs in the Packs filter', async ({ page }) => {
    // The packs route answers an object, not a bare array (the presets route answers an array).
    await page.unroute('**/openclaw/packs**');
    await page.route('**/openclaw/packs**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          packs: [
            { name: 'anime-styles', version: '1.2.0', type: 'preset', author: 'rookie' },
            { name: 'sdxl-portrait-flow', version: '0.4.1', type: 'template', author: 'studio-team' },
          ],
        }),
      });
    });

    await clickTab(page, 'Library');
    await page.locator('#lib-filter-btns button[data-cat="packs"]').click();

    const items = page.locator('#lib-list .openclaw-list-item');
    await expect(items).toHaveCount(2);
    await expect(page.locator('#lib-list')).not.toContainText('No items found.');
    await expect(items.nth(0)).toContainText('anime-styles');
    await expect(items.nth(0)).toContainText('v1.2.0');
    await expect(items.nth(0)).toContainText('by rookie');
    await expect(items.nth(1)).toContainText('sdxl-portrait-flow');
    await expect(items.nth(0).locator('button[data-action="export-pack"]')).toHaveText('Export');
    await expect(items.nth(0).locator('button[data-action="delete-pack"]')).toHaveText('Uninst');

    await page.locator('#lib-search').fill('sdxl');
    await expect(items).toHaveCount(1);
    await expect(items.first()).toContainText('sdxl-portrait-flow');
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

    const plainFaces = {};
    for (const [setName, colors] of Object.entries(HOST_COLOR_SETS)) {
      const style = await applyHostColors(page, colors);
      await expect(page.locator('.openclaw-sidebar-container')).toHaveAttribute('data-openclaw-theme', setName);
      await expect
        .poll(async () => {
          const fills = await readFilterFills(page, '#lib-filter-btns button[data-cat]', 'cat');
          const fill = fills.find(([cat]) => cat === 'prompt')[1];
          const segment = await tokenFace(page, 'seg-face');
          return fill === segment ? 'segment face' : `${fill} != ${segment}`;
        })
        .toBe('segment face');
      plainFaces[setName] = await tokenFace(page, 'seg-face');
      await style.evaluate((node) => node.remove());
    }
    expect(plainFaces.dark).not.toBe(plainFaces.light);
  });

  for (const [setName, colors] of Object.entries(HOST_COLOR_SETS)) {
    test(`marks exactly the selected filter as active under the ${setName} host colours`, async ({ page }) => {
      await applyHostColors(page, colors);
      await expect(page.locator('.openclaw-sidebar-container')).toHaveAttribute('data-openclaw-theme', setName);
      await clickTab(page, 'Library');
      await expect(page.locator('#lib-list .openclaw-list-item')).toHaveCount(2);

      const selector = '#lib-filter-btns button[data-cat]';
      const categories = ['all', 'prompt', 'params', 'packs'];
      const plain = await tokenFace(page, 'seg-face');
      const primary = await tokenFace(page, 'seg-face-selected');
      const buttonFace = await tokenFace(page, 'face-neutral');
      await page.mouse.move(0, 0);

      // The selected filter is marked by aria-pressed and carries the selected segment face (not a green primary):
      // before any click the default filter (All) must already carry it while the others carry the plain segment face.
      // This also proves that the product sheet and the host colours are applied. The two faces must differ, or
      // "exactly one is active" could pass vacuously.
      expect(primary).not.toBe(plain);
      expect(await tokenFace(page, 'face-primary')).not.toBe(primary);
      await expect(page.locator('#lib-filter-btns')).toHaveAttribute('role', 'group');
      await expect(page.locator('#lib-filter-btns')).toHaveAttribute('aria-label', 'Category');
      await expect
        .poll(async () => (await readFilterFills(page, selector, 'cat'))[0][1])
        .toBe(primary);

      const expectOnlyActive = async (active) => {
        await page.mouse.move(0, 0);
        await expect
          .poll(async () => page.locator(selector).evaluateAll((buttons) => buttons.map((button) => [button.dataset.cat, button.getAttribute('aria-pressed')])), { timeout: 5000 })
          .toEqual(categories.map((cat) => [cat, cat === active ? 'true' : 'false']));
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
        // A control outside the filter group keeps the ordinary button face throughout, which is not the segment face.
        const newBtnFill = await faceOf(page.locator('#lib-new-btn'));
        expect(newBtnFill).toBe(buttonFace);
        expect(newBtnFill).not.toBe(plain);
      }
    });
  }
});
