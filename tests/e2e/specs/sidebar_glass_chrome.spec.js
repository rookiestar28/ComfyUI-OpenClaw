import { expect, test } from '@playwright/test';

import { openBoardPage } from '../fixtures/sidebar_board_fixtures.js';

// Glass chrome acceptance, read in the browser (computed styles and geometry only; nothing is read back from the style
// sheets). A1 the material and the contrast of what sits on it; A2 and A5 nothing under the capsule at rest, scrolled
// content passes under it, a focused element scrolls fully clear, at every width; A3 the solid fallbacks; A4 no glass
// inside glass. The contrast arithmetic below is an independent copy, not the product's.
// No 6-column case: the 12-key fixture never reaches six columns at these widths (the widest key needs about 125 px), so
// the widths below cover the 2-, 3- and 4-column layouts that do occur.

const THEMES = ['dark', 'light'];
// Widths that realise the 2-, 3-, 4- and 6-column track layouts (the measured widest key needs about 125 px).
const WIDTHS = [312, 373, 501, 560, 800];
const TEXT_MIN = 4.55;
const MARK_MIN = 3.05;

const CONTRAST_SOURCE = `
  const parse = (text) => {
    const m = String(text).trim().match(/^#([0-9a-f]{6})$/i);
    if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)).concat([1]);
    // Chromium reports a colour-mix() result as color(srgb r g b / a) with channels in 0..1.
    const c = String(text).match(/color\\(srgb ([^)]*)\\)/);
    if (c) {
      const q = c[1].split(/[\\s\\/]+/).filter(Boolean).map(Number);
      return [q[0] * 255, q[1] * 255, q[2] * 255, q[3] === undefined ? 1 : q[3]];
    }
    const n = String(text).match(/rgba?\\(([^)]*)\\)/);
    const p = n[1].split(/[\\s,\\/]+/).filter(Boolean).map(Number);
    return [p[0], p[1], p[2], p[3] === undefined ? 1 : p[3]];
  };
  const over = (top, bottom) => [0, 1, 2].map((i) => top[i] * top[3] + bottom[i] * (1 - top[3])).concat([1]);
  const lin = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
`;

// The Alerts fixture only seeds notifications; the popover opens with the Alerts button.
async function openAlerts(page) {
  await page.getByRole('button', { name: /^Alerts/ }).click();
  await expect(page.locator('#openclaw-notification-panel')).toBeVisible();
}

// The Library fixture lists presets; the Edit Preset dialog opens from the first row's edit button.
async function openEditor(page) {
  await page.locator('#lib-list .openclaw-list-item').first().waitFor();
  await page.locator('#lib-list button[data-action="edit"]').first().click();
  await expect(page.locator('#lib-editor')).toBeVisible();
}

async function readCapsule(page) {
  return page.evaluate(() => {
    const root = document.querySelector('.openclaw-sidebar-container');
    const chrome = document.querySelector('.openclaw-chrome');
    const style = getComputedStyle(chrome);
    const rect = chrome.getBoundingClientRect();
    const rootRect = root.getBoundingClientRect();
    const track = document.querySelector('.openclaw-tabs').getBoundingClientRect();
    return {
      position: style.position,
      zIndex: style.zIndex,
      radius: style.borderTopLeftRadius,
      backdrop: style.backdropFilter || style.webkitBackdropFilter,
      background: style.backgroundColor,
      top: rect.top - rootRect.top,
      left: rect.left - rootRect.left,
      right: rootRect.right - rect.right,
      bottom: rect.bottom,
      rootTop: rootRect.top,
      heightProperty: root.style.getPropertyValue('--openclaw-chrome-height'),
      trackWidth: track.width,
      rootWidth: rootRect.width,
    };
  });
}

test.describe('Glass chrome (A1): the material and its contrast over black and white', () => {
  for (const theme of THEMES) {
    test(`the capsule is a 16 px glass surface 8 px in from the top and sides, and its text and marks hold the contrast (${theme})`, async ({ page }) => {
      await openBoardPage(page, { fixture: 'settings', width: 560, theme });
      await page.locator('.openclaw-mode-badge').waitFor({ state: 'attached' });
      const capsule = await readCapsule(page);
      expect(capsule.position).toBe('absolute');
      expect(capsule.zIndex).toBe('10');
      expect(capsule.radius).toBe('16px');
      expect(capsule.top).toBeCloseTo(8, 0);
      expect(capsule.left).toBeCloseTo(8, 0);
      expect(capsule.right).toBeCloseTo(8, 0);
      expect(capsule.backdrop).toMatch(/blur\(24px\)/);
      expect(capsule.backdrop).toMatch(/saturate\((1\.8|180%)\)/);
      expect(capsule.background).toBe(theme === 'dark' ? 'rgba(34, 35, 40, 0.82)' : 'rgba(250, 250, 252, 0.8)');

      const result = await page.evaluate((source) => {
        const helpers = new Function(`${source}; return { parse, over, ratio };`)();
        const { parse, over, ratio } = helpers;
        const root = document.querySelector('.openclaw-sidebar-container');
        const token = (name) => getComputedStyle(root).getPropertyValue(`--openclaw-${name}`).trim();
        const fill = parse(getComputedStyle(document.querySelector('.openclaw-chrome')).backgroundColor);
        const failures = [];
        for (const [label, backdrop] of [['black', [0, 0, 0, 1]], ['white', [255, 255, 255, 1]]]) {
          const surface = over(fill, backdrop);
          const text = [
            ['title', getComputedStyle(document.querySelector('.openclaw-title')).color],
            ['version', getComputedStyle(document.querySelector('.openclaw-version')).color],
          ];
          for (const [name, color] of text) {
            const value = ratio(parse(color), surface);
            if (value < 4.55) failures.push(`${name} over ${label}: ${value.toFixed(2)}`);
          }
          for (const tone of ['tone-ok', 'tone-info', 'tone-warn', 'tone-error', 'text-3']) {
            const value = ratio(parse(token(tone)), surface);
            if (value < 3.05) failures.push(`${tone} mark over ${label}: ${value.toFixed(2)}`);
          }
        }
        // The mode chip has an opaque face: its text is measured on that face, whatever is under the capsule.
        const chip = document.querySelector('.openclaw-mode-badge');
        const chipStyle = getComputedStyle(chip);
        const face = parse(chipStyle.backgroundColor);
        if (face[3] !== 1) {
          const solid = parse(token('glass-solid') || token('surface-1'));
          const flattened = over(face, solid);
          const value = ratio(parse(chipStyle.color), flattened);
          if (value < 4.55) failures.push(`mode chip text: ${value.toFixed(2)}`);
        }
        return { failures, chipAlpha: face[3] };
      }, CONTRAST_SOURCE);
      expect(result.failures, result.failures.join('; ')).toEqual([]);
    });
  }
});

test.describe('Glass chrome (A2, A5): nothing under the capsule at rest, scrolled content passes under it', () => {
  for (const width of WIDTHS) {
    test(`at ${width}px the first content starts below the capsule, scrolled content passes under it and a focused element scrolls clear`, async ({ page }) => {
      await openBoardPage(page, { fixture: 'settings', width, theme: 'dark' });
      await page.locator('.openclaw-collapsible-section').first().waitFor({ state: 'attached' });
      const capsule = await readCapsule(page);
      // The controller wrote the capsule height plus its inset, and the track keeps W - 32.
      expect(Number.parseFloat(capsule.heightProperty)).toBeCloseTo(capsule.bottom - capsule.rootTop, 0);
      expect(capsule.trackWidth).toBeCloseTo(capsule.rootWidth - 32, 0);

      const measure = () => page.evaluate(() => {
        const chrome = document.querySelector('.openclaw-chrome').getBoundingClientRect();
        const scroll = document.querySelector('#openclaw-settings-scroll');
        const first = scroll.firstElementChild.getBoundingClientRect();
        const focusable = scroll.querySelector('input, select, textarea, button');
        return {
          capsuleBottom: chrome.bottom,
          firstTop: first.top,
          scrollTop: scroll.scrollTop,
          scrollable: scroll.scrollHeight > scroll.clientHeight + 1,
          focusableTop: focusable ? focusable.getBoundingClientRect().top : null,
        };
      });

      const rest = await measure();
      expect(rest.scrollTop).toBe(0);
      expect(rest.firstTop, 'at rest the first content is below the capsule').toBeGreaterThanOrEqual(rest.capsuleBottom - 0.5);

      expect(rest.scrollable, 'the Settings page is taller than the window').toBe(true);
      await page.evaluate(() => { const scroll = document.querySelector('#openclaw-settings-scroll'); scroll.scrollTop = 300; });
      const scrolled = await measure();
      expect(scrolled.firstTop, 'scrolled content passes under the capsule').toBeLessThan(scrolled.capsuleBottom);

      // A keyboard-focused element scrolls fully clear of the capsule: scroll the page to its end, then focus the first control.
      await page.evaluate(() => {
        const scroll = document.querySelector('#openclaw-settings-scroll');
        scroll.scrollTop = scroll.scrollHeight;
        scroll.querySelector('input, select, textarea, button').focus();
      });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const focused = await measure();
      expect(focused.focusableTop, 'the focused control sits below the capsule').toBeGreaterThanOrEqual(focused.capsuleBottom - 0.5);
    });
  }

  test('the Parameter Lab page starts its title block below the capsule at rest', async ({ page }) => {
    await openBoardPage(page, { fixture: 'parameter-lab', width: 560, theme: 'dark' });
    const result = await page.evaluate(() => {
      const chrome = document.querySelector('.openclaw-chrome').getBoundingClientRect();
      const header = document.querySelector('.openclaw-lab-header').getBoundingClientRect();
      return { capsuleBottom: chrome.bottom, headerTop: header.top };
    });
    expect(result.headerTop).toBeGreaterThanOrEqual(result.capsuleBottom - 0.5);
  });

  test('the Alerts popover hangs under the capsule and never over it', async ({ page }) => {
    await openBoardPage(page, { fixture: 'alerts', width: 373, theme: 'dark' });
    await openAlerts(page);
    const result = await page.evaluate(() => {
      const chrome = document.querySelector('.openclaw-chrome').getBoundingClientRect();
      const panel = document.querySelector('#openclaw-notification-panel');
      return { hidden: panel.hidden, capsuleBottom: chrome.bottom, panelTop: panel.getBoundingClientRect().top };
    });
    expect(result.hidden).toBe(false);
    expect(result.panelTop).toBeGreaterThanOrEqual(result.capsuleBottom - 0.5);
    expect(result.panelTop - result.capsuleBottom).toBeLessThanOrEqual(12);
  });
});

async function readGlass(page, selector) {
  return page.evaluate((target) => {
    const style = getComputedStyle(document.querySelector(target));
    return {
      backdrop: style.backdropFilter || style.webkitBackdropFilter,
      background: style.backgroundColor,
      outlineStyle: style.outlineStyle,
      outlineWidth: style.outlineWidth,
    };
  }, selector);
}

test.describe('Glass chrome (A3): solid fallbacks', () => {
  test('under reduced transparency the capsule and the popover are opaque with no filter and a visible edge', async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
    await openBoardPage(page, { fixture: 'alerts', width: 560, theme: 'dark' });
    await openAlerts(page);
    for (const selector of ['.openclaw-chrome', '#openclaw-notification-panel']) {
      const glass = await readGlass(page, selector);
      expect(glass.backdrop, selector).toBe('none');
      expect(glass.background, selector).toMatch(/^rgb\(/);
      expect(glass.outlineStyle).toBe('solid');
      expect(glass.outlineWidth).toBe('1px');
    }
  });

  test('under reduced transparency the dialog is opaque with no filter', async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
    await openBoardPage(page, { fixture: 'library-edit', width: 560, theme: 'dark' });
    await openEditor(page);
    const glass = await readGlass(page, '#lib-editor');
    expect(glass.backdrop).toBe('none');
    expect(glass.background).toMatch(/^rgb\(/);
  });

  test('under forced colours the capsule and the popover have no filter and a visible edge', async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await openBoardPage(page, { fixture: 'alerts', width: 560, theme: 'dark' });
    await openAlerts(page);
    for (const selector of ['.openclaw-chrome', '#openclaw-notification-panel']) {
      const glass = await readGlass(page, selector);
      expect(glass.backdrop, selector).toBe('none');
      expect(glass.outlineStyle).toBe('solid');
      expect(glass.outlineWidth).toBe('1px');
    }
  });

  test('the fallback edge does not move the capsule or the track', async ({ page }) => {
    await openBoardPage(page, { fixture: 'settings', width: 560, theme: 'dark' });
    const normal = await readCapsule(page);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
    const reduced = await readCapsule(page);
    expect(reduced.trackWidth).toBeCloseTo(normal.trackWidth, 1);
    expect(reduced.bottom).toBeCloseTo(normal.bottom, 1);
  });
});

test.describe('Glass chrome (A4): no glass inside glass', () => {
  for (const fixture of ['settings', 'alerts', 'library-edit']) {
    test(`on the ${fixture} page no element with a backdrop filter has an ancestor with one`, async ({ page }) => {
      await openBoardPage(page, { fixture, width: 560, theme: 'dark' });
      if (fixture === 'alerts') await openAlerts(page);
      if (fixture === 'library-edit') await openEditor(page);
      const result = await page.evaluate(() => {
        const filtered = (element) => {
          const style = getComputedStyle(element);
          return (style.backdropFilter || style.webkitBackdropFilter || 'none') !== 'none';
        };
        const glass = [...document.querySelectorAll('.openclaw-sidebar-container *')].filter(filtered);
        const nested = glass.filter((element) => {
          for (let parent = element.parentElement; parent; parent = parent.parentElement) if (filtered(parent)) return true;
          return false;
        });
        const fixedInside = glass.flatMap((element) => [...element.querySelectorAll('*')].filter((child) => getComputedStyle(child).position === 'fixed'));
        return { count: glass.length, nested: nested.map((element) => element.className), fixedInside: fixedInside.length };
      });
      expect(result.count).toBeGreaterThanOrEqual(1);
      expect(result.nested).toEqual([]);
      expect(result.fixedInside).toBe(0);
    });
  }
});
