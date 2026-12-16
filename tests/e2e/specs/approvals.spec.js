import { expect, test } from '@playwright/test';
import {
  clickTab,
  mockComfyUiCore,
  waitForAdminConsoleReady,
  waitForOpenClawReady,
} from '../utils/helpers.js';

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

const pendingApproval = {
  approval_id: 'apr-001',
  template_id: 'render_portrait',
  status: 'pending',
  requested_at: '2026-03-05T10:00:00Z',
  source: 'telegram',
  inputs: { prompt: 'portrait', style: 'studio' },
};

function normalizeApiPath(pathname) {
  const stripped = pathname.startsWith('/api/') ? pathname.slice(4) : pathname;
  return stripped.replace(/\/+$/, '');
}

function isApprovalsListPath(pathname) {
  const path = normalizeApiPath(pathname);
  return path === '/openclaw/approvals' || path === '/moltbot/approvals';
}

function isApprovalDetailPath(pathname) {
  const path = normalizeApiPath(pathname);
  return /^\/(openclaw|moltbot)\/approvals\/[^/]+$/.test(path);
}

function isApprovalActionPath(pathname, action) {
  const path = normalizeApiPath(pathname);
  return new RegExp(`^\\/(openclaw|moltbot)\\/approvals\\/[^/]+\\/${action}$`).test(path);
}

function approvalIdFromPath(pathname) {
  const parts = normalizeApiPath(pathname).split('/').filter(Boolean);
  if (parts.length < 3) return '';
  return decodeURIComponent(parts[2] || '');
}

async function mockApprovalApis(page, { listStatus = 200, listData = [pendingApproval], approveStatus = 200 } = {}) {
  let approvals = [...listData];

  const handler = async (route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (request.method() === 'GET' && isApprovalDetailPath(url.pathname)) {
      const id = approvalIdFromPath(url.pathname);
      const match = approvals.find((item) => item.approval_id === id);
      await route.fulfill({
        status: match ? 200 : 404,
        contentType: 'application/json',
        body: JSON.stringify(match ? { approval: match } : { error: 'not_found' }),
      });
      return;
    }

    if (request.method() === 'GET' && isApprovalsListPath(url.pathname)) {
      const statusFilter = String(url.searchParams.get('status') || '').trim().toLowerCase();
      const filtered = statusFilter
        ? approvals.filter((item) => String(item.status || '').toLowerCase() === statusFilter)
        : approvals;
      await route.fulfill({
        status: listStatus,
        contentType: 'application/json',
        body: JSON.stringify(
          listStatus === 200 ? { approvals: filtered } : { error: 'approval_list_failed' },
        ),
      });
      return;
    }

    if (request.method() === 'POST' && isApprovalActionPath(url.pathname, 'approve')) {
      const id = approvalIdFromPath(url.pathname);
      if (approveStatus === 200) {
        approvals = approvals.map((item) =>
          item.approval_id === id
            ? { ...item, status: 'approved' }
            : item,
        );
      }
      await route.fulfill({
        status: approveStatus,
        contentType: 'application/json',
        body: JSON.stringify(
          approveStatus === 200
            ? { executed: true, prompt_id: 'prompt-42' }
            : { error: 'approve_failed' },
        ),
      });
      return;
    }

    if (request.method() === 'POST' && isApprovalActionPath(url.pathname, 'reject')) {
      const id = approvalIdFromPath(url.pathname);
      approvals = approvals.map((item) =>
        item.approval_id === id
          ? { ...item, status: 'rejected' }
          : item,
      );
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true }),
      });
      return;
    }

    await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'not_found' }) });
  };

  const patterns = [
    '**/openclaw/approvals**',
    '**/moltbot/approvals**',
    '**/api/openclaw/approvals**',
    '**/api/moltbot/approvals**',
  ];

  for (const pattern of patterns) {
    await page.route(pattern, handler);
  }
}

test.describe('Approvals surfaces', () => {
  test.beforeEach(async ({ page }) => {
    await mockComfyUiCore(page);
    await page.addInitScript(() => {
      window.confirm = () => true;
      window.alert = () => {};
    });
  });

  test('loads pending approvals and allows approve action', async ({ page }) => {
    await mockApprovalApis(page);
    await page.goto('test-harness.html');
    await waitForOpenClawReady(page);
    await clickTab(page, 'Approvals');

    await expect(page.locator('#apr-list .openclaw-list-item')).toHaveCount(1);
    await expect(page.locator('#apr-list')).toContainText('render_portrait');

    const approveButton = page.locator('#apr-list').getByRole('button', { name: 'Approve' }).first();
    await expect(approveButton).toBeVisible();

    const approveRequest = page.waitForRequest((req) => {
      const url = new URL(req.url());
      return req.method() === 'POST' && isApprovalActionPath(url.pathname, 'approve');
    });

    await approveButton.click();
    await approveRequest;

    await expect
      .poll(async () => {
        const text = (await page.locator('#apr-list').innerText()).trim();
        if (text.includes('Loading...')) return 'loading';
        if (text.includes('APPROVED') || text.includes('No requests found.')) return 'done';
        return 'pending';
      }, { timeout: 15000 })
      .toBe('done');
  });

  test('shows approval list fetch failures inside the sidebar', async ({ page }) => {
    await mockApprovalApis(page, { listStatus: 500, listData: [] });
    await page.goto('test-harness.html');
    await waitForOpenClawReady(page);
    await clickTab(page, 'Approvals');

    await expect(page.locator('.openclaw-error-box')).toContainText('approval_list_failed');
  });

  test('host colour sets change the plain filter fill', async ({ page }) => {
    await mockApprovalApis(page);
    await page.goto('test-harness.html');
    await waitForOpenClawReady(page);
    await clickTab(page, 'Approvals');
    await expect(page.locator('#apr-list .openclaw-list-item')).toHaveCount(1, { timeout: 15000 });
    await page.mouse.move(0, 0);

    const plainFills = {};
    for (const [setName, colors] of Object.entries(HOST_COLOR_SETS)) {
      const style = await applyHostColors(page, colors);
      await expect
        .poll(async () => {
          const fills = await readFilterFills(page, '#apr-filter-btns button[data-status]', 'status');
          return fills.find(([status]) => status === 'approved')[1];
        })
        .toBe(hexToRgb(colors['--comfy-input-bg']));
      plainFills[setName] = hexToRgb(colors['--comfy-input-bg']);
      await style.evaluate((node) => node.remove());
    }
    expect(plainFills.dark).not.toBe(plainFills.light);
  });

  for (const [setName, colors] of Object.entries(HOST_COLOR_SETS)) {
    test(`marks exactly the selected status filter as active under the ${setName} host colours`, async ({ page }) => {
      await mockApprovalApis(page);
      await page.goto('test-harness.html');
      await waitForOpenClawReady(page);
      await applyHostColors(page, colors);
      await clickTab(page, 'Approvals');
      await expect(page.locator('#apr-list .openclaw-list-item')).toHaveCount(1, { timeout: 15000 });

      const selector = '#apr-filter-btns button[data-status]';
      const statuses = ['pending', 'approved', 'rejected', ''];
      const plain = hexToRgb(colors['--comfy-input-bg']);
      await page.mouse.move(0, 0);

      // Before any click the default filter (Pending) must already be painted differently: this also proves
      // that the product sheet and the host colours are applied.
      await expect
        .poll(async () => (await readFilterFills(page, selector, 'status'))[0][1])
        .not.toBe(plain);
      const primary = (await readFilterFills(page, selector, 'status'))[0][1];
      expect(primary).not.toBe(plain);

      const expectOnlyActive = async (active) => {
        await page.mouse.move(0, 0);
        await expect
          .poll(async () => readFilterFills(page, selector, 'status'), { timeout: 5000 })
          .toEqual(statuses.map((status) => [status, status === active ? primary : plain]));
      };

      await expectOnlyActive('pending');
      for (const status of ['approved', 'rejected', '', 'pending']) {
        // Behaviour that must not change: the list request carries the clicked status.
        const listRequest = page.waitForRequest((req) => {
          const url = new URL(req.url());
          return (
            req.method() === 'GET' &&
            isApprovalsListPath(url.pathname) &&
            (url.searchParams.get('status') || '') === status
          );
        });
        await page.locator(`#apr-filter-btns button[data-status="${status}"]`).click();
        await listRequest;
        await expectOnlyActive(status);

        // A control outside the filter group keeps the plain fill throughout.
        const refreshFill = await page
          .locator('#apr-refresh-btn')
          .evaluate((node) => getComputedStyle(node).backgroundColor);
        expect(refreshFill).toBe(plain);
      }
    });
  }

  test('keeps admin console pending approvals aligned with sidebar data', async ({ page, baseURL }) => {
    await mockApprovalApis(page);
    await page.goto('test-harness.html');
    await waitForOpenClawReady(page);
    await clickTab(page, 'Approvals');
    await expect(page.locator('#apr-list .openclaw-list-item')).toHaveCount(1, { timeout: 15000 });
    await expect(page.locator('#apr-list .openclaw-list-item').first()).toContainText('apr-001');

    await page.goto(new URL('/web/admin_console.html', baseURL).toString());
    await waitForAdminConsoleReady(page);
    await page.locator('#refreshApprovals').click();

    await expect(page.locator('#approvalsList')).toContainText('apr-001', { timeout: 15000 });
    await expect(page.locator('#approvalsList')).toContainText('render_portrait', { timeout: 15000 });
  });
});
