import { expect, test } from '@playwright/test';

import { clickTab, mockComfyUiCore } from '../utils/helpers.js';

// A host without the sidebar-tab API gets a menu button and a floating panel at the right edge. The harness leaves the
// API out when the page is opened with `?legacyHost` (a test-only switch in the mock app). The panel is a page-body
// child outside the sidebar root, so the usual readiness helper (which waits for the sidebar header) does not apply
// before it is opened.

const PAGE = 'test-harness.html?legacyHost=1';

// The host colour sets choose the panel's light or dark theme (the resolver reads --comfy-menu-bg).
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

async function openLegacyHost(page, viewport) {
  await page.setViewportSize(viewport);
  await mockComfyUiCore(page);
  await page.addInitScript(() => {
    window.confirm = () => true;
    window.alert = () => {};
  });
  await page.goto(PAGE);
  await page.waitForFunction(() => window.__openclawTestReady === true || window.__openclawTestError, null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.__openclawTestError)).toBeNull();
  // The harness page pins its own "Ready for Testing" badge to the top right corner (fixed, z-index 10000), over the
  // panel's close button, so a pointer action on the button never reaches it. A real host has no such badge.
  await page.addStyleTag({ content: '#test-status { display: none !important; }' });
}

const menuButton = (page) => page.locator('body > button', { hasText: 'OpenClaw' });
const panelOf = (page) => page.locator('.openclaw-floating-panel');

async function openPanel(page) {
  await menuButton(page).click();
  await expect(panelOf(page)).toBeVisible();
  await expect(panelOf(page).locator('.openclaw-header')).toBeVisible();
}

// The colour or face a token resolves to inside the panel, read from a probe that takes it from the token.
async function tokenValue(page, token, property) {
  return page.evaluate(
    ({ name, prop }) => {
      const panel = document.querySelector('.openclaw-floating-panel');
      const probe = document.createElement('div');
      probe.style[prop] = `var(--openclaw-${name})`;
      panel.appendChild(probe);
      const style = getComputedStyle(probe);
      const value = prop === 'background' ? `${style.backgroundImage} | ${style.backgroundColor}` : style[prop];
      probe.remove();
      return value;
    },
    { name: token, prop: property },
  );
}

const faceOf = (locator) =>
  locator.evaluate((node) => {
    const style = getComputedStyle(node);
    return `${style.backgroundImage} | ${style.backgroundColor}`;
  });

test.describe('Legacy host floating panel', () => {
  test('is hidden until the menu button is pressed and sits at the right edge with 16 px insets', async ({ page }) => {
    await openLegacyHost(page, { width: 1280, height: 800 });
    await expect(menuButton(page)).toBeVisible();
    await expect(page.locator('.openclaw-floating-panel')).toHaveCount(0);

    await openPanel(page);
    const box = await panelOf(page).boundingBox();
    expect(box.x + box.width).toBeCloseTo(1280 - 16, 0);
    expect(box.y).toBeCloseTo(16, 0);
    expect(box.height).toBeCloseTo(800 - 32, 0);
    expect(box.width).toBeCloseTo(600, 0);
  });

  test('narrows to the window at 600 px and lets the content scroll sideways inside the panel', async ({ page }) => {
    await openLegacyHost(page, { width: 600, height: 800 });
    await openPanel(page);

    const box = await panelOf(page).boundingBox();
    expect(box.width).toBeCloseTo(600 - 32, 0);
    expect(box.x).toBeCloseTo(16, 0);

    const content = panelOf(page).locator('.openclaw-floating-content');
    // The host sizes itself in CSS: no inline sizing on the mounted content (the sidebar floor would clip it).
    expect(await content.evaluate((node) => [node.style.minWidth, node.style.width, node.style.flexBasis])).toEqual(['', '', '']);
    const overflow = await content.evaluate((node) => ({
      overflowX: getComputedStyle(node).overflowX,
      scrollWidth: node.scrollWidth,
      clientWidth: node.clientWidth,
      right: node.getBoundingClientRect().right,
    }));
    expect(overflow.overflowX).toBe('auto');
    expect(overflow.clientWidth).toBeLessThanOrEqual(600 - 32);
    // The sidebar keeps its own floor, so there is more to scroll to than fits, and the content stays inside the panel.
    expect(overflow.scrollWidth).toBeGreaterThan(overflow.clientWidth);
    expect(overflow.right).toBeLessThanOrEqual(box.x + box.width + 0.5);

    await content.evaluate((node) => {
      node.scrollLeft = 40;
    });
    expect(await content.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.scrollX)).toBe(0);
  });

  test('fills the panel at 1280 px without clipping and without a horizontal scrollbar', async ({ page }) => {
    await openLegacyHost(page, { width: 1280, height: 800 });
    await openPanel(page);

    const box = await panelOf(page).boundingBox();
    const content = panelOf(page).locator('.openclaw-floating-content');
    const geometry = await content.evaluate((node) => ({
      scrollWidth: node.scrollWidth,
      clientWidth: node.clientWidth,
      left: node.getBoundingClientRect().left,
      right: node.getBoundingClientRect().right,
    }));
    expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth);
    expect(geometry.left).toBeGreaterThanOrEqual(box.x - 0.5);
    expect(geometry.right).toBeLessThanOrEqual(box.x + box.width + 0.5);
    // The mounted container reaches the panel's inner edge (no 1 px border takes width from it: the edge is an outline).
    expect(geometry.clientWidth).toBeCloseTo(600, 0);
  });

  test('scrolls its content inside the panel, not the page', async ({ page }) => {
    await openLegacyHost(page, { width: 1280, height: 420 });
    await openPanel(page);
    await clickTab(page, 'Settings');

    // The mounted sidebar fills the content box (its root is as tall as the box) and scrolls the tab inside itself: the
    // Settings page scroller is `#openclaw-settings-scroll`.
    const scroller = panelOf(page).locator('#openclaw-settings-scroll');
    await expect(scroller).toBeVisible();
    // The floating capsule (title bar and tab track) lies over the top of the scroll area by design and scrolled content
    // passes under it, so a wheel is measured where a user can see the content: the lowest point of the scroller that the
    // hit test still gives to the scroller, found by scanning up from its bottom edge.
    const state = () =>
      scroller.evaluate((node) => {
        const box = node.getBoundingClientRect();
        const track = document.querySelector('.openclaw-floating-panel .openclaw-tabs')?.getBoundingClientRect();
        const rect = (r) => (r ? { x: r.x, y: r.y, width: r.width, height: r.height, bottom: r.bottom } : null);
        const x = box.x + box.width / 2;
        let point = null;
        let freeTop = null;
        for (let y = Math.min(box.bottom, window.innerHeight) - 4; y > box.y; y -= 4) {
          const probe = document.elementFromPoint(x, y);
          if (probe && node.contains(probe)) {
            point ??= { x, y };
            freeTop = y;
          } else if (point) {
            break;
          }
        }
        const centre = document.elementFromPoint(x, box.y + box.height / 2);
        return {
          scrollTop: node.scrollTop,
          scrollHeight: node.scrollHeight,
          clientHeight: node.clientHeight,
          overflowY: getComputedStyle(node).overflowY,
          scrollerRect: rect(box),
          trackRect: rect(track),
          centreTarget: centre ? `${centre.tagName.toLowerCase()}.${String(centre.className).slice(0, 60)}` : null,
          uncoveredPoint: point,
          // From the top of the uncovered run (found by 4 px steps) to the bottom of the visible scroller.
          uncoveredHeight: point ? Math.min(box.bottom, window.innerHeight) - freeTop : 0,
        };
      });
    // The precondition first: there is something to scroll, and an uncovered point of the scroller exists.
    const before = await state();
    console.log(`scroll case before the wheel: ${JSON.stringify(before)}`);
    expect(before.scrollHeight).toBeGreaterThan(before.clientHeight);
    expect(before.scrollTop).toBe(0);
    expect(before.uncoveredPoint, `no point of the scroller is free of the tab track at this window height: ${JSON.stringify(before)}`).not.toBeNull();

    // The page may already sit at an offset (the harness page is taller than a short window), so the requirement is that the
    // wheel does not move the page: a delta against the value read before it, not an absolute zero.
    const pageBefore = await page.evaluate(() => ({
      scrollY: window.scrollY,
      scrollHeight: document.scrollingElement.scrollHeight,
      innerHeight: window.innerHeight,
    }));
    console.log(`scroll case page before the wheel: ${JSON.stringify(pageBefore)}`);

    await page.mouse.move(before.uncoveredPoint.x, before.uncoveredPoint.y);
    await page.mouse.wheel(0, 300);
    try {
      await expect.poll(async () => (await state()).scrollTop).toBeGreaterThan(0);
    } catch (error) {
      console.log(`scroll case after the wheel: ${JSON.stringify(await state())}`);
      throw error;
    }
    const pageAfter = await page.evaluate(() => window.scrollY);
    console.log(`scroll case after the wheel: scrollTop ${(await state()).scrollTop}, page scrollY ${pageAfter}`);
    expect(pageAfter - pageBefore.scrollY, `the wheel moved the page from ${pageBefore.scrollY} to ${pageAfter}`).toBe(0);
    // The panel itself stays put: its content box does not move or grow.
    const after = await panelOf(page).boundingBox();
    expect(after.y).toBeCloseTo(16, 0);
    expect(after.height).toBeCloseTo(420 - 32, 0);
  });

  for (const theme of ['dark', 'light']) {
    test(`draws the panel, bar, caption and close button per the board in the ${theme} theme`, async ({ page }) => {
      await openLegacyHost(page, { width: 1280, height: 800 });
      await openPanel(page);
      await applyHostColors(page, HOST_COLOR_SETS[theme]);
      await expect
        .poll(() => panelOf(page).evaluate((node) => node.dataset.openclawTheme ?? 'dark'))
        .toBe(theme);

      const panel = panelOf(page);
      const bar = panel.locator('.openclaw-floating-bar');
      const caption = panel.locator('.openclaw-floating-caption');
      const close = panel.locator('.openclaw-floating-close');
      const content = panel.locator('.openclaw-floating-content');

      const panelStyle = await panel.evaluate((node) => {
        const style = getComputedStyle(node);
        return {
          position: style.position,
          display: style.display,
          flexDirection: style.flexDirection,
          boxSizing: style.boxSizing,
          borderTopWidth: style.borderTopWidth,
          outlineStyle: style.outlineStyle,
          outlineWidth: style.outlineWidth,
          outlineOffset: style.outlineOffset,
          outlineColor: style.outlineColor,
          borderRadius: style.borderRadius,
          overflow: style.overflow,
          backgroundColor: style.backgroundColor,
          color: style.color,
          boxShadow: style.boxShadow,
          zIndex: style.zIndex,
        };
      });
      expect(panelStyle).toMatchObject({
        position: 'fixed',
        display: 'flex',
        flexDirection: 'column',
        boxSizing: 'border-box',
        borderTopWidth: '0px',
        outlineStyle: 'solid',
        outlineWidth: '1px',
        outlineOffset: '-1px',
        borderRadius: '12px',
        overflow: 'hidden',
        zIndex: '9000',
      });
      expect(panelStyle.backgroundColor).toBe(await tokenValue(page, 'canvas', 'backgroundColor'));
      expect(panelStyle.color).toBe(await tokenValue(page, 'text-1', 'color'));
      expect(panelStyle.boxShadow).not.toBe('none');

      const barStyle = await bar.evaluate((node) => {
        const style = getComputedStyle(node);
        return {
          height: style.height,
          paddingLeft: style.paddingLeft,
          paddingRight: style.paddingRight,
          justifyContent: style.justifyContent,
          alignItems: style.alignItems,
          borderBottomWidth: style.borderBottomWidth,
          borderBottomColor: style.borderBottomColor,
          backgroundColor: style.backgroundColor,
        };
      });
      expect(barStyle).toMatchObject({
        height: '36px',
        paddingLeft: '14px',
        paddingRight: '4px',
        justifyContent: 'space-between',
        alignItems: 'center',
        borderBottomWidth: '1px',
      });
      expect(barStyle.backgroundColor).toBe(await tokenValue(page, 'surface-1', 'backgroundColor'));
      expect(barStyle.borderBottomColor).toBe(await tokenValue(page, 'line-strong', 'color'));

      await expect(caption).toHaveText('OPENCLAW');
      const captionStyle = await caption.evaluate((node) => {
        const style = getComputedStyle(node);
        return { fontWeight: style.fontWeight, fontSize: style.fontSize, letterSpacing: style.letterSpacing, color: style.color };
      });
      expect(captionStyle.fontWeight).toBe('600');
      expect(captionStyle.color).toBe(await tokenValue(page, 'text-3', 'color'));
      expect(Number.parseFloat(captionStyle.letterSpacing)).toBeCloseTo(0.06 * Number.parseFloat(captionStyle.fontSize), 1);

      const closeBox = await close.boundingBox();
      expect([closeBox.width, closeBox.height]).toEqual([28, 28]);
      const closeStyle = await close.evaluate((node) => {
        const style = getComputedStyle(node);
        return { borderRadius: style.borderRadius, borderTopWidth: style.borderTopWidth, cursor: style.cursor, color: style.color, display: style.display };
      });
      expect(closeStyle).toMatchObject({ borderRadius: '7px', borderTopWidth: '1px', cursor: 'pointer', display: 'grid' });
      expect(closeStyle.color).toBe(await tokenValue(page, 'text-2', 'color'));
      expect(await faceOf(close)).toBe(await tokenValue(page, 'face-neutral', 'background'));

      // The bar sits above the content and the content takes the rest of the panel.
      const [barBox, contentBox, panelBox] = await Promise.all([bar.boundingBox(), content.boundingBox(), panel.boundingBox()]);
      expect(barBox.y).toBeCloseTo(panelBox.y, 0);
      expect(contentBox.y).toBeCloseTo(barBox.y + barBox.height, 0);
      expect(contentBox.y + contentBox.height).toBeCloseTo(panelBox.y + panelBox.height, 0);

      // Hover and pressed faces come from the shared neutral tokens.
      await close.hover();
      expect(await faceOf(close)).toBe(await tokenValue(page, 'face-neutral-hover', 'background'));
      await page.mouse.down();
      expect(await faceOf(close)).toBe(await tokenValue(page, 'face-neutral-pressed', 'background'));
      await page.mouse.up();
      await page.mouse.move(0, 0);
    });
  }

  test('keeps an edge in forced-colors mode (the transparent outline is drawn)', async ({ page }) => {
    await openLegacyHost(page, { width: 1280, height: 800 });
    await openPanel(page);
    await page.emulateMedia({ forcedColors: 'active' });
    const outline = await panelOf(page).evaluate((node) => {
      const style = getComputedStyle(node);
      return { color: style.outlineColor, width: style.outlineWidth, style: style.outlineStyle };
    });
    expect(outline.width).toBe('1px');
    expect(outline.style).toBe('solid');
    expect(outline.color).not.toBe('transparent');
    expect(outline.color).not.toBe('rgba(0, 0, 0, 0)');
  });

  test('reaches the close button with Tab, draws the focus ring, closes on Enter and reopens', async ({ page }) => {
    await openLegacyHost(page, { width: 1280, height: 800 });
    await openPanel(page);

    // The menu button holds the focus after the click; the panel is appended after it, so Tab lands on the close button.
    await page.keyboard.press('Tab');
    const close = panelOf(page).locator('.openclaw-floating-close');
    await expect(close).toBeFocused();
    await expect(close).toHaveAttribute('aria-label', 'Close OpenClaw panel');
    await expect(close).toHaveAttribute('type', 'button');
    const ring = await close.evaluate((node) => {
      const style = getComputedStyle(node);
      return { style: style.outlineStyle, width: style.outlineWidth, offset: style.outlineOffset, color: style.outlineColor };
    });
    expect(ring).toMatchObject({ style: 'solid', width: '2px', offset: '2px' });
    expect(ring.color).toBe(await tokenValue(page, 'accent', 'color'));
    // At keyboard focus the glyph is drawn in text 1, as on hover (board 14), not in the resting text 2.
    expect(await close.evaluate((node) => getComputedStyle(node).color)).toBe(await tokenValue(page, 'text-1', 'color'));

    await page.keyboard.press('Enter');
    await expect(panelOf(page)).toBeHidden();
    expect(await panelOf(page).evaluate((node) => getComputedStyle(node).display)).toBe('none');
    // Close unmounts the UI (it lets go of the host), but the hidden panel keeps its DOM; only reopening mounts it again.
    await expect(panelOf(page).locator('.openclaw-header')).toBeHidden();

    await menuButton(page).click();
    await expect(panelOf(page)).toBeVisible();
    await expect(panelOf(page).locator('.openclaw-header')).toBeVisible();
    await expect(page.locator('.openclaw-floating-panel')).toHaveCount(1);
  });

  test('is covered by the help modal opened from the panel', async ({ page }) => {
    await openLegacyHost(page, { width: 1280, height: 800 });
    await openPanel(page);
    await clickTab(page, 'Settings');
    await panelOf(page).locator('.openclaw-help-btn').first().click();

    const overlay = page.locator('.openclaw-modal-overlay');
    await expect(overlay).toBeVisible();
    const covered = await page.evaluate(() => {
      const panel = document.querySelector('.openclaw-floating-panel').getBoundingClientRect();
      const top = document.elementFromPoint(panel.x + panel.width / 2, panel.y + 80);
      return Boolean(top?.closest('.openclaw-modal-overlay'));
    });
    expect(covered).toBe(true);
  });
});
