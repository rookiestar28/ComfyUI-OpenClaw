import { test, expect } from '@playwright/test';
import { mockComfyUiCore, waitForOpenClawReady, clickTab } from '../utils/helpers.js';

// Settings behaviour that needs a real browser: the retirement notice under the Model row in both themes, and what a
// provider change does to the Model and Base URL fields.

const HOST_COLOR_SETS = Object.freeze({
    dark: Object.freeze({ '--comfy-menu-bg': '#202020', '--comfy-input-bg': '#303030', '--fg-color': '#eeeeee', '--border-color': '#444444' }),
    light: Object.freeze({ '--comfy-menu-bg': '#f3f3f3', '--comfy-input-bg': '#ffffff', '--fg-color': '#222222', '--border-color': '#c5c5c5' }),
});

const SAVED_URL = 'http://127.0.0.1:8080/v1';
const PROVIDERS = [
    { id: 'openai', label: 'OpenAI', default_model: 'gpt-6-luna' },
    { id: 'groq', label: 'Groq', default_model: 'openai/gpt-oss-120b' },
];
const NOTICE = { code: 'llm_model_retiring', date: '2027-01-14', replacement: 'gpt-6-luna' };

const apiPath = (url) => {
    const { pathname } = new URL(url);
    return pathname.startsWith('/api/') ? pathname.slice(4) : pathname;
};

async function openSettings(page, { config = {}, sources = {}, notice = null, colors = null } = {}) {
    await mockComfyUiCore(page);
    await page.route('**/config**', async (route) => {
        if (route.request().method() !== 'GET' || !/^\/(openclaw|moltbot)\/config$/.test(apiPath(route.request().url()))) {
            await route.fallback();
            return;
        }
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                ok: true,
                config: { provider: 'openai', model: 'gpt-4o', base_url: '', timeout_sec: 120, max_retries: 3, ...config },
                sources,
                providers: PROVIDERS,
                model_notice: notice,
                apply: {},
            }),
        });
    });
    await page.route('**/logs/tail**', (route) => route.fulfill({ status: 200, body: JSON.stringify({ ok: true, content: [] }) }));
    await page.route('**/health**', async (route) => {
        if (!/^\/(openclaw|moltbot)\/health$/.test(apiPath(route.request().url()))) {
            await route.fallback();
            return;
        }
        await route.fulfill({ status: 200, body: JSON.stringify({ ok: true, config: { llm_key_configured: true }, pack: { version: 'test' } }) });
    });
    await page.goto('test-harness.html');
    await waitForOpenClawReady(page);
    if (colors) {
        const rules = Object.entries(colors).map(([name, value]) => `${name}: ${value};`).join(' ');
        await page.addStyleTag({ content: `:root { ${rules} }` });
        await page.evaluate(() => document.documentElement.setAttribute('data-host-palette', '1'));
    }
    await clickTab(page, 'Settings');
    await expect(page.getByRole('heading', { name: 'LLM Settings' })).toBeVisible({ timeout: 10000 });
}

const modelRow = (page) => page.locator('.openclaw-form-row').filter({ has: page.locator('input[list="openclaw-model-list"]') });
const modelInput = (page) => page.locator('input[list="openclaw-model-list"]');
const baseUrlInput = (page) => page.getByPlaceholder('Leave empty for provider default');
const providerSelect = (page) => page.getByRole('combobox').first();

test.describe('Settings model retirement notice', () => {
    for (const [theme, colors] of Object.entries(HOST_COLOR_SETS)) {
        test(`shows the notice inside the Model row in the ${theme} theme`, async ({ page }, testInfo) => {
            await openSettings(page, { notice: NOTICE, colors });
            await expect(page.locator('.openclaw-sidebar-container')).toHaveAttribute('data-openclaw-theme', theme);

            const notice = page.locator('[data-model-notice]');
            await expect(notice).toBeVisible();
            await expect(notice).toHaveText(
                'gpt-4o will be shut down by its provider on 2027-01-14. Choose a current model, for example gpt-6-luna.',
            );
            const warn = await notice.evaluate((node) => {
                const probe = document.createElement('span');
                probe.style.color = 'var(--openclaw-tone-warn)';
                node.parentElement.appendChild(probe);
                const value = getComputedStyle(probe).color;
                probe.remove();
                return value;
            });
            expect(await notice.evaluate((node) => getComputedStyle(node).color)).toBe(warn);

            // The notice wraps inside the row; it never widens it.
            const row = await modelRow(page).boundingBox();
            const box = await notice.boundingBox();
            expect(box.x).toBeGreaterThanOrEqual(row.x);
            expect(box.x + box.width).toBeLessThanOrEqual(row.x + row.width + 0.5);

            await modelRow(page).screenshot({ path: testInfo.outputPath(`model-row-${theme}-with-notice.png`) });
        });

        test(`draws the Model row without a notice in the ${theme} theme`, async ({ page }, testInfo) => {
            await openSettings(page, { colors });
            await expect(modelRow(page)).toBeVisible();
            await expect(page.locator('[data-model-notice]')).toHaveCount(0);
            await modelRow(page).screenshot({ path: testInfo.outputPath(`model-row-${theme}-without-notice.png`) });
        });
    }
});

test.describe('Settings provider change', () => {
    test('clears the base URL and fills in the default model, then restores both', async ({ page }) => {
        await openSettings(page, { config: { base_url: SAVED_URL } });
        await expect(baseUrlInput(page)).toHaveValue(SAVED_URL);

        await providerSelect(page).selectOption('groq');
        await expect(baseUrlInput(page)).toHaveValue('');
        await expect(modelInput(page)).toHaveValue('openai/gpt-oss-120b');

        await providerSelect(page).selectOption('openai');
        await expect(baseUrlInput(page)).toHaveValue(SAVED_URL);
        await expect(modelInput(page)).toHaveValue('gpt-4o');
    });

    test('leaves fields that the environment locks', async ({ page }) => {
        await openSettings(page, { config: { base_url: SAVED_URL }, sources: { base_url: 'env', model: 'env' } });
        await providerSelect(page).selectOption('groq');
        await expect(baseUrlInput(page)).toHaveValue(SAVED_URL);
        await expect(modelInput(page)).toHaveValue('gpt-4o');
    });
});
