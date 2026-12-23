import { expect, test } from '@playwright/test';

import { SAMPLE_PNG_BASE64, SAMPLE_PREFLIGHT_INPUT, SAMPLE_REFINER_FORM, SAMPLE_REFINER_IMAGE_BASE64, buildParameterLabPlan, openBoardPage } from '../fixtures/sidebar_board_fixtures.js';
import { NAV_TOKENS, gradientStops } from '../../frontend/unit/support/sidebar_nav_model.js';

// Computed-style checks for the sidebar chrome: the title bar, the tab track and its navigation keys, the disclosure
// rows, the file field, the diagnostics ring, and the Jobs and Parameter Lab rows. Every value is read in the browser
// with getBoundingClientRect and getComputedStyle; nothing is read back from the style sheets. The expected column
// counts come from an independent copy of the arithmetic below, not from the product module.

const WIDTHS = [340, 373, 560, 600, 800];
// The widest key needs about 125 px (measured), so the narrow widths hold two columns and the wide ones four.
// GUARD: 560 px is the one width where the platform's UI font decides the count. The page uses system-ui, so the widest
// label (Model Manager) is 87 px on Windows (key 125 px) and 92 px on the ubuntu-latest runner (key 130 px). The track is
// 528 px wide at 560 px on Windows (520 px inside its padding), and four columns need a key of at most 127 px, so Windows
// holds 4 and ubuntu-latest holds 3 (the 92 px label comes from the hosted run log). Do not set a single number for
// every platform: the claim table below is the measured count per platform, and the oracle assertions in the test stay
// the independent check on both. Add a platform here only with the widest key measured on it. The other widths are not
// font-sensitive and keep one value.
const COLUMNS_AT_560 = { linux: 3 }[process.platform] ?? 4;
const EXPECTED_COLUMNS = { 340: 2, 373: 2, 560: COLUMNS_AT_560, 600: 4, 800: 4 };
const THEMES = ['dark', 'light'];

// Independent oracle for the adaptive grid: key width = side padding 8 + icon 16 + gap 6 + label + side padding 8.
function expectedColumns({ trackClientWidth, trackPadding, labelWidth, count }) {
  const keyWidth = 8 + 16 + 6 + labelWidth + 8;
  const inner = trackClientWidth - 2 * trackPadding;
  const most = Math.min(6, Math.max(1, Math.floor((inner + 4) / (keyWidth + 4))));
  const rows = Math.ceil(count / Math.min(most, count));
  return Math.ceil(count / rows);
}

function hexToRgb(hex) {
  const value = hex.replace('#', '');
  return `${parseInt(value.slice(0, 2), 16)},${parseInt(value.slice(2, 4), 16)},${parseInt(value.slice(4, 6), 16)}`;
}

function rgbStops(computed) {
  return [...String(computed).matchAll(/rgba?\(([^)]*)\)/g)].map((match) => match[1].split(',').slice(0, 3).map((part) => part.trim()).join(','));
}

// Chromium reports a colour-mix() result as color(srgb r g b / a) with channels in 0..1, and a plain colour as rgb() or rgba().
// Read both forms into [r, g, b, a] with the channels in 0..255.
function parseColor(text) {
  const value = String(text).trim();
  const srgb = value.match(/^color\(srgb ([^)]*)\)$/);
  if (srgb) {
    const parts = srgb[1].split(/[\s/]+/).filter(Boolean).map(Number);
    return [parts[0] * 255, parts[1] * 255, parts[2] * 255, parts[3] === undefined ? 1 : parts[3]];
  }
  const plain = value.match(/^rgba?\(([^)]*)\)$/);
  if (!plain) throw new Error('unreadable colour: ' + value);
  const parts = plain[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  return [parts[0], parts[1], parts[2], parts[3] === undefined ? 1 : parts[3]];
}

async function readTrack(page) {
  return page.evaluate(() => {
    const track = document.querySelector('.openclaw-tabs');
    const style = getComputedStyle(track);
    const trackRect = track.getBoundingClientRect();
    const keys = [...track.querySelectorAll('.openclaw-tab')].filter((key) => key.getBoundingClientRect().width > 0);
    const widest = Math.max(...keys.map((key) => key.querySelector('.openclaw-tab-label').scrollWidth));
    return {
      columnsProperty: track.style.getPropertyValue('--openclaw-nav-columns'),
      templateColumns: style.gridTemplateColumns.split(' ').length,
      display: style.display,
      gap: style.columnGap,
      rowGap: style.rowGap,
      padding: [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft],
      radius: style.borderTopLeftRadius,
      clientWidth: track.clientWidth,
      right: trackRect.right,
      left: trackRect.left,
      count: keys.length,
      widestLabel: widest,
      keys: keys.map((key) => {
        const rect = key.getBoundingClientRect();
        const keyStyle = getComputedStyle(key);
        const label = key.querySelector('.openclaw-tab-label');
        return {
          height: rect.height,
          left: rect.left,
          right: rect.right,
          radius: keyStyle.borderTopLeftRadius,
          paddingLeft: keyStyle.paddingLeft,
          paddingRight: keyStyle.paddingRight,
          gap: keyStyle.columnGap,
          fontSize: keyStyle.fontSize,
          labelWhole: label.scrollWidth <= label.clientWidth + 0.5,
          // The icon is a host icon-font glyph (an empty <i> on the standalone page); its fixed 16 px slot is what gives it a box.
          iconFontSize: getComputedStyle(key.querySelector('.openclaw-tab-icon')).fontSize,
          iconWidth: key.querySelector('.openclaw-tab-icon').getBoundingClientRect().width,
          iconHeight: key.querySelector('.openclaw-tab-icon').getBoundingClientRect().height,
        };
      }),
    };
  });
}

async function faceStops(page, selector) {
  return page.evaluate((target) => getComputedStyle(document.querySelector(target)).backgroundImage, selector);
}

test.describe('Sidebar chrome, computed styles', () => {
  for (const width of WIDTHS) {
    test(`the track at ${width}px: adaptive columns, whole labels, key and track geometry`, async ({ page }) => {
      await openBoardPage(page, { fixture: 'settings', width });
      const track = await readTrack(page);
      expect(track.display).toBe('grid');
      expect(track.gap).toBe('4px');
      expect(track.rowGap).toBe('4px');
      expect(track.padding).toEqual(['4px', '4px', '4px', '4px']);
      expect(track.radius).toBe('10px');
      expect(track.count).toBe(12);
      const expected = expectedColumns({ trackClientWidth: track.clientWidth, trackPadding: 4, labelWidth: track.widestLabel, count: track.count });
      expect(Number(track.columnsProperty), 'the controller writes the oracle column count').toBe(expected);
      expect(expected, `the narrow claim: ${width}px holds ${EXPECTED_COLUMNS[width]} columns (widest key ${track.widestLabel + 38}px on ${process.platform})`).toBe(EXPECTED_COLUMNS[width]);
      expect(track.templateColumns, 'the grid really uses that many columns').toBe(expected);
      for (const key of track.keys) {
        expect(key.height).toBeCloseTo(44, 0);
        expect(key.radius).toBe('7px');
        expect(key.paddingLeft).toBe('8px');
        expect(key.paddingRight).toBe('8px');
        expect(key.gap).toBe('6px');
        expect(key.fontSize).toBe('12px');
        expect(key.iconFontSize).toBe('16px');
        // The icon slot is a fixed 16 px box, so it has this width even where no icon font loads (the board page, a late font).
        expect(key.iconWidth).toBeCloseTo(16, 0);
        expect(key.iconHeight).toBeCloseTo(16, 0);
        expect(key.labelWhole, 'every label is whole').toBe(true);
        expect(key.right).toBeLessThanOrEqual(track.right + 0.5);
        expect(key.left).toBeGreaterThanOrEqual(track.left - 0.5);
      }
    });
  }

  for (const theme of THEMES) {
    test(`navigation key faces in the ${theme} theme: rest, selected, hover, pressed and the recessed track`, async ({ page }) => {
      await openBoardPage(page, { fixture: 'settings', width: 560, theme });
      const model = NAV_TOKENS[theme];
      const wanted = (name) => gradientStops(model[name]).map(hexToRgb);

      const trackColor = await page.evaluate(() => getComputedStyle(document.querySelector('.openclaw-tabs')).backgroundColor);
      expect(rgbStops(trackColor)).toEqual([hexToRgb(model['nav-track'])]);

      expect(rgbStops(await faceStops(page, '.openclaw-tab.active'))).toEqual(wanted('nav-face-selected'));
      expect(rgbStops(await faceStops(page, '.openclaw-tab:not(.active)'))).toEqual(wanted('nav-face'));

      const rest = page.locator('.openclaw-tab:not(.active)').nth(1);
      await rest.hover();
      await expect
        .poll(async () => rgbStops(await rest.evaluate((element) => getComputedStyle(element).backgroundImage)))
        .toEqual(wanted('nav-face-hover'));

      await page.mouse.down();
      await expect
        .poll(async () => rgbStops(await rest.evaluate((element) => getComputedStyle(element).backgroundImage)))
        .toEqual(wanted('nav-face-pressed'));
      // Release away from the key so the press does not switch tabs.
      await page.mouse.move(1270, 890);
      await page.mouse.up();
    });
  }

  for (const width of [560, 600, 800]) {
    test(`the title bar at ${width}px is one 48px line in order, and the tab order skips the mode chip`, async ({ page }) => {
      await openBoardPage(page, { fixture: 'settings', width });
      // The mode chip is created after the health call returns.
      await page.locator('.openclaw-mode-badge').waitFor({ state: 'attached' });
      const bar = await page.evaluate(() => {
        const header = document.querySelector('.openclaw-header');
        const pick = (selector) => {
          const element = document.querySelector(selector);
          const rect = element.getBoundingClientRect();
          return { left: rect.left, centre: rect.top + rect.height / 2, width: rect.width, text: (element.textContent || '').trim() };
        };
        return {
          height: header.getBoundingClientRect().height,
          dot: pick('.openclaw-status-dot'),
          title: pick('.openclaw-title'),
          version: pick('.openclaw-version'),
          mode: pick('.openclaw-mode-badge'),
          link: pick('.openclaw-repo-link'),
          toggle: pick('#openclaw-notification-toggle'),
          titleStyle: (({ fontSize, fontWeight }) => ({ fontSize, fontWeight }))(getComputedStyle(document.querySelector('.openclaw-title'))),
          versionSize: getComputedStyle(document.querySelector('.openclaw-version')).fontSize,
          dotSize: [getComputedStyle(document.querySelector('.openclaw-status-dot')).width, getComputedStyle(document.querySelector('.openclaw-status-dot')).height],
        };
      });
      expect(bar.height).toBeGreaterThanOrEqual(47.5);
      expect(bar.height).toBeLessThanOrEqual(49);
      const order = [bar.dot, bar.title, bar.version, bar.mode, bar.link, bar.toggle];
      for (let index = 1; index < order.length; index += 1) {
        expect(order[index].left, `element ${index} sits right of element ${index - 1}`).toBeGreaterThan(order[index - 1].left);
        expect(Math.abs(order[index].centre - order[0].centre), `element ${index} is on the first line`).toBeLessThanOrEqual(2);
      }
      expect(bar.title.text).toBe('OpenClaw');
      expect(bar.titleStyle).toEqual({ fontSize: '14px', fontWeight: '600' });
      expect(bar.versionSize).toBe('11px');
      expect(bar.dotSize).toEqual(['8px', '8px']);
      expect(bar.link.text).toContain('GitHub');

      // Keyboard order follows the DOM, not the visual order: from the title the next stops are the link, then Alerts.
      await page.evaluate(() => {
        const title = document.querySelector('.openclaw-title');
        title.setAttribute('tabindex', '-1');
        title.focus();
      });
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => document.activeElement.className)).toContain('openclaw-repo-link');
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => document.activeElement.id)).toBe('openclaw-notification-toggle');
      expect(await page.evaluate(() => document.querySelector('.openclaw-mode-badge').tabIndex)).toBe(-1);

      // The wrapper takes no box of its own, so both controls must keep their names and roles.
      await expect(page.getByRole('link', { name: 'View on GitHub' })).toBeVisible();
      await expect(page.getByRole('button', { name: /^Alerts/ })).toBeVisible();
    });
  }

  for (const [width, theme] of [[373, 'dark'], [560, 'dark'], [560, 'light'], [800, 'dark']]) {
    test(`the Alerts popover floats under the track at ${width}px (${theme}) without moving the content`, async ({ page }) => {
      await openBoardPage(page, { fixture: 'alerts', width, theme });
      const measure = () => page.evaluate(() => {
        const rectOf = (selector) => {
          const element = document.querySelector(selector);
          const rect = element.getBoundingClientRect();
          return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, width: rect.width, height: rect.height };
        };
        const panel = document.querySelector('#openclaw-notification-panel');
        const item = panel.querySelector('.openclaw-notification-item');
        const itemDot = item ? getComputedStyle(item.querySelector('.openclaw-notification-source'), '::before') : null;
        return {
          hidden: panel.hidden,
          position: getComputedStyle(panel).position,
          panel: rectOf('#openclaw-notification-panel'),
          track: rectOf('.openclaw-tabs'),
          content: rectOf('.openclaw-content'),
          root: rectOf('.openclaw-sidebar-container'),
          radius: getComputedStyle(panel).borderTopLeftRadius,
          items: panel.querySelectorAll('.openclaw-notification-item').length,
          itemRadius: item ? getComputedStyle(item).borderTopLeftRadius : null,
          dot: itemDot ? [itemDot.width, itemDot.height] : null,
          actionHeights: item ? [...item.querySelectorAll('.openclaw-notification-actions button')].map((button) => button.getBoundingClientRect().height) : [],
        };
      });
      const closed = await measure();
      expect(closed.hidden).toBe(true);
      await page.getByRole('button', { name: /^Alerts/ }).click();
      const open = await measure();
      expect(open.hidden).toBe(false);
      expect(open.position).toBe('absolute');
      // The content keeps its place: the popover is not a block in the flow.
      expect(open.content.top).toBeCloseTo(closed.content.top, 1);
      expect(open.content.height).toBeCloseTo(closed.content.height, 1);
      // It hangs under the track (not over the keys) and stays inside the sidebar.
      expect(open.panel.top).toBeGreaterThanOrEqual(open.track.bottom - 1);
      expect(open.panel.left).toBeGreaterThanOrEqual(open.root.left);
      expect(open.panel.right).toBeLessThanOrEqual(open.root.right + 0.5);
      expect(open.panel.width).toBeLessThanOrEqual(364.5);
      expect(open.radius).toBe('14px');
      expect(open.items).toBe(2);
      expect(open.itemRadius).toBe('10px');
      expect(open.dot).toEqual(['8px', '8px']);
      for (const height of open.actionHeights) expect(height).toBeGreaterThanOrEqual(31.5);
      // Closing returns to the first state.
      await page.getByRole('button', { name: /^Alerts/ }).click();
      expect((await measure()).hidden).toBe(true);
    });
  }

  for (const [width, theme] of [[560, 'dark'], [560, 'light']]) {
    test(`Settings follows the board 05 type, dots, locked field and collapsed card at ${width}px (${theme})`, async ({ page }) => {
      await openBoardPage(page, { fixture: 'settings', width, theme });
      await page.locator('.openclaw-row-group').first().waitFor({ state: 'attached' });
      await page.locator('.openclaw-collapsible-section').first().waitFor({ state: 'attached' });
      const data = await page.evaluate(() => {
        const style = (element, pseudo) => getComputedStyle(element, pseudo || null);
        const health = [...document.querySelectorAll('.openclaw-section')].find((section) => section.querySelector('h4')?.textContent === 'System Health');
        const key = health.querySelector('.openclaw-kv-key');
        const chip = health.querySelector('.openclaw-kv-val.ok, .openclaw-kv-val.error');
        const label = document.querySelector('.openclaw-form-row .openclaw-label');
        const locked = document.querySelector('.openclaw-row-group .openclaw-input:disabled');
        const row = locked ? locked.closest('.openclaw-form-row') : null;
        const collapsed = [...document.querySelectorAll('.openclaw-collapsible-section')].filter((section) => section.querySelector('.openclaw-collapsible-header[aria-expanded="false"]'));
        const help = document.querySelector('.openclaw-help-btn');
        return {
          keyWeight: style(key).fontWeight,
          keySize: style(key).fontSize,
          labelWeight: style(label).fontWeight,
          chipDot: chip ? { width: style(chip, '::before').width, height: style(chip, '::before').height, gap: style(chip).columnGap } : null,
          lockedBackground: locked ? style(locked).backgroundColor : null,
          rowBackground: row ? style(row.parentElement).backgroundColor : null,
          cardBackground: style(document.querySelector('.openclaw-section')).backgroundColor,
          collapsedHeights: collapsed.map((section) => section.getBoundingClientRect().height),
          helpColor: help ? style(help).color : null,
          primaryText: style(label).color,
        };
      });
      expect(data.keyWeight).toBe('500');
      expect(data.keySize).toBe('12px');
      expect(data.labelWeight).toBe('500');
      if (data.chipDot) expect(data.chipDot).toEqual({ width: '6px', height: '6px', gap: '5px' });
      // The locked field is one step below the row group it sits in (the group is surface 2, the field surface 1).
      if (data.lockedBackground) {
        expect(data.lockedBackground).toBe(data.cardBackground);
        expect(data.lockedBackground).not.toBe(data.rowBackground);
      }
      expect(data.collapsedHeights.length).toBeGreaterThan(0);
      for (const height of data.collapsedHeights) expect(height).toBeCloseTo(44, 0);
      if (data.helpColor) expect(data.helpColor).not.toBe(data.primaryText);
    });
  }

  for (const [width, theme] of [[373, 'dark'], [560, 'dark'], [560, 'light'], [600, 'dark']]) {
    test(`Settings reads as grouped lists at ${width}px (${theme}): aligned control column, equal pairs, closed disclosures`, async ({ page }) => {
      await openBoardPage(page, { fixture: 'settings', width, theme });
      await page.locator('.openclaw-row-group').first().waitFor({ state: 'attached' });
      await page.locator('.openclaw-collapsible-section').first().waitFor({ state: 'attached' });
      const read = () => page.evaluate(() => {
        const rect = (element) => {
          const box = element.getBoundingClientRect();
          return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
        };
        const llm = [...document.querySelectorAll('.openclaw-section')].find((section) => section.querySelector('h4')?.textContent === 'LLM Settings');
        const group = llm.querySelector('.openclaw-row-group');
        const rows = [...group.querySelectorAll(':scope > .openclaw-form-row')].map((row) => {
          const head = row.querySelector('.openclaw-form-row-head');
          const control = [...row.children].find((child) => child !== head && getComputedStyle(child).display !== 'none');
          return { label: row.querySelector('label').textContent.trim(), height: row.getBoundingClientRect().height, head: rect(head), control: rect(control), row: rect(row) };
        });
        const pair = llm.querySelector('.openclaw-btn-pair');
        const buttons = [...pair.querySelectorAll('button')].map((button) => ({ text: button.textContent.trim(), ...rect(button) }));
        const health = [...document.querySelectorAll('.openclaw-section')].find((section) => section.querySelector('h4')?.textContent === 'System Health');
        const kv = [...health.querySelectorAll('.openclaw-row-group > .openclaw-kv-row')].map((row) => ({
          height: row.getBoundingClientRect().height,
          valueRight: rect(row.lastElementChild).right,
          rowRight: rect(row).right,
          chip: getComputedStyle(row.lastElementChild).borderTopLeftRadius,
        }));
        const keyStore = document.querySelector('.openclaw-collapsible-section');
        const logs = [...document.querySelectorAll('.openclaw-collapsible-section')].find((section) => section.textContent.includes('Recent Logs'));
        const section = getComputedStyle(llm);
        const scroll = document.querySelector('#openclaw-settings-scroll');
        return {
          card: { radius: section.borderTopLeftRadius, padding: section.paddingTop, border: section.borderTopWidth },
          group: { radius: getComputedStyle(group).borderTopLeftRadius, rect: rect(group) },
          rows,
          buttons,
          kv,
          keyStoreHeader: rect(keyStore.querySelector('button.openclaw-collapsible-header')).height,
          keyStoreNote: rect(keyStore.querySelector('.openclaw-note')).height,
          keyStoreContent: getComputedStyle(keyStore.querySelector('.openclaw-collapsible-content')).display,
          logsHeader: rect(logs.querySelector('button.openclaw-collapsible-header')).height,
          logsContent: getComputedStyle(logs.querySelector('.openclaw-collapsible-content')).display,
          logsHelp: logs.querySelectorAll('.openclaw-help-btn').length,
          overflow: scroll.scrollWidth - scroll.clientWidth,
        };
      });
      const closed = await read();
      expect(closed.card).toEqual({ radius: '12px', padding: '16px', border: '0px' });
      expect(closed.group.radius).toBe('10px');
      expect(closed.rows.map((row) => row.label)).toEqual(['Provider', 'Model', 'Base URL', 'Timeout (sec)', 'Max Retries', 'Admin Token']);
      for (const row of closed.rows) {
        expect(row.height, `${row.label} row is at least 44px`).toBeGreaterThanOrEqual(43.5);
        expect(row.head.right, `${row.label}: label column ends before the control`).toBeLessThanOrEqual(row.control.left + 0.5);
        expect(row.control.right, `${row.label}: control stays inside the row`).toBeLessThanOrEqual(row.row.right + 0.5);
        expect(row.control.width, `${row.label}: control column is at most 280px`).toBeLessThanOrEqual(280.5);
      }
      // Every field's left edge lines up, and where the row has room the column is exactly 280 px.
      const lefts = closed.rows.map((row) => row.control.left);
      expect(Math.max(...lefts) - Math.min(...lefts)).toBeLessThanOrEqual(0.5);
      if (width >= 560) for (const row of closed.rows) expect(row.control.width).toBeCloseTo(280, 0);
      // The pair shares its row equally: Test Connection left of Save, same width, same line.
      expect(closed.buttons.map((button) => button.text)).toEqual(['Test Connection', 'Save']);
      expect(Math.abs(closed.buttons[0].width - closed.buttons[1].width)).toBeLessThanOrEqual(1);
      expect(Math.abs(closed.buttons[0].top - closed.buttons[1].top)).toBeLessThanOrEqual(1);
      expect(closed.buttons[0].right).toBeLessThanOrEqual(closed.buttons[1].left);
      // Read-only rows: 44 px, the value at the right edge of the row, the state as a chip.
      expect(closed.kv.length).toBe(2);
      for (const row of closed.kv) {
        expect(row.height).toBeGreaterThanOrEqual(43.5);
        expect(row.rowRight - row.valueRight).toBeCloseTo(12, 0);
      }
      expect(closed.kv[1].chip).toBe('10px');
      // The key store and the logs are closed disclosures: 44 px headers, content hidden, the description with it.
      expect(closed.keyStoreHeader).toBeCloseTo(44, 0);
      expect(closed.keyStoreContent).toBe('none');
      expect(closed.keyStoreNote).toBe(0);
      expect(closed.logsHeader).toBeCloseTo(44, 0);
      expect(closed.logsContent).toBe('none');
      expect(closed.logsHelp).toBe(0);
      expect(closed.overflow).toBeLessThanOrEqual(1);

      // Open the key store: the check/save pair is equal and the danger button is alone at the right of the next line.
      await page.locator('.openclaw-collapsible-section').first().locator('button.openclaw-collapsible-header').click();
      const store = await page.evaluate(() => {
        const content = document.querySelector('.openclaw-collapsible-section .openclaw-collapsible-content');
        const rect = (element) => {
          const box = element.getBoundingClientRect();
          return { left: box.left, right: box.right, top: box.top, width: box.width };
        };
        const pair = content.querySelector('.openclaw-btn-pair');
        const buttons = [...pair.querySelectorAll('button')].map((button) => ({ text: button.textContent.trim(), ...rect(button) }));
        const note = content.querySelector('.openclaw-note');
        return { buttons, pair: rect(pair), noteVisible: note.getBoundingClientRect().height > 0 };
      });
      expect(store.noteVisible).toBe(true);
      expect(store.buttons.map((button) => button.text)).toEqual(['Check Status', 'Save Key', 'Clear Stored Key']);
      expect(Math.abs(store.buttons[0].width - store.buttons[1].width)).toBeLessThanOrEqual(1);
      expect(Math.abs(store.buttons[0].top - store.buttons[1].top)).toBeLessThanOrEqual(1);
      expect(store.buttons[2].top).toBeGreaterThan(store.buttons[0].top + 8);
      expect(store.buttons[2].right).toBeCloseTo(store.pair.right, 0);
    });
  }

  for (const [width, theme] of [[373, 'dark'], [560, 'dark'], [560, 'light'], [800, 'dark']]) {
    test(`Approvals reads as board 06 at ${width}px (${theme}): segmented filter, item blocks, equal action thirds`, async ({ page }) => {
      await openBoardPage(page, { fixture: 'approvals', width, theme });
      await page.locator('.openclaw-approval-item').first().waitFor({ state: 'attached' });
      const data = await page.evaluate(() => {
        const rect = (element) => {
          const box = element.getBoundingClientRect();
          return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
        };
        const face = (element) => { const style = getComputedStyle(element); return `${style.backgroundImage} | ${style.backgroundColor}`; };
        const track = document.querySelector('#apr-filter-btns');
        const segments = [...track.querySelectorAll('button[data-status]')];
        const refresh = document.querySelector('#apr-refresh-btn');
        const list = document.querySelector('#apr-list');
        const card = list.querySelector('.openclaw-list-card');
        const items = [...card.querySelectorAll('.openclaw-approval-item')].map((item) => {
          const buttons = [...item.querySelectorAll('.openclaw-approval-actions button')];
          const badge = item.querySelector('.openclaw-badge');
          return {
            rect: rect(item),
            background: getComputedStyle(item).backgroundColor,
            radius: getComputedStyle(item).borderTopLeftRadius,
            padding: getComputedStyle(item).paddingTop,
            buttons: buttons.map((button) => ({ text: button.textContent.trim(), ...rect(button) })),
            badge: rect(badge),
            title: { size: getComputedStyle(item.querySelector('.openclaw-approval-title')).fontSize, weight: getComputedStyle(item.querySelector('.openclaw-approval-title')).fontWeight },
          };
        });
        const pageScroll = document.querySelector('.openclaw-tab-pane.active') || list;
        return {
          track: { rect: rect(track), padding: getComputedStyle(track).paddingTop, radius: getComputedStyle(track).borderTopLeftRadius },
          segments: segments.map((segment) => ({
            height: segment.getBoundingClientRect().height,
            width: segment.getBoundingClientRect().width,
            pressed: segment.getAttribute('aria-pressed'),
            weight: getComputedStyle(segment).fontWeight,
            face: face(segment),
          })),
          refresh: { rect: rect(refresh), face: face(refresh) },
          card: { rect: rect(card), radius: getComputedStyle(card).borderTopLeftRadius, padding: getComputedStyle(card).paddingTop, background: getComputedStyle(card).backgroundColor },
          items,
          overflow: pageScroll.scrollWidth - pageScroll.clientWidth,
        };
      });
      // Filter row: four equal 32px segments in a 10px-radius track with 3px padding; Refresh is 32px, ordinary, at the right.
      expect(data.track.radius).toBe('10px');
      expect(data.track.padding).toBe('3px');
      expect(data.segments).toHaveLength(4);
      for (const segment of data.segments) {
        expect(segment.height).toBeCloseTo(32, 0);
        expect(Math.abs(segment.width - data.segments[0].width)).toBeLessThanOrEqual(1);
      }
      expect(data.segments.map((segment) => segment.pressed)).toEqual(['true', 'false', 'false', 'false']);
      expect(data.segments[0].weight).toBe('600');
      expect(data.segments[1].weight).toBe('500');
      expect(data.segments[0].face).not.toBe(data.segments[1].face);
      expect(new Set(data.segments.slice(1).map((segment) => segment.face)).size).toBe(1);
      expect(data.refresh.rect.height).toBeCloseTo(32, 0);
      expect(data.refresh.rect.left).toBeGreaterThan(data.track.rect.right);
      expect(data.refresh.face).not.toBe(data.segments[1].face);
      expect(Math.abs((data.refresh.rect.top + data.refresh.rect.bottom) / 2 - (data.track.rect.top + data.track.rect.bottom) / 2)).toBeLessThanOrEqual(1);
      // The list card (surface 1, radius 12, padding 16) holds two surface-2 blocks (radius 10, padding 12).
      expect(data.card.radius).toBe('12px');
      expect(data.card.padding).toBe('16px');
      expect(data.items).toHaveLength(2);
      for (const item of data.items) {
        expect(item.radius).toBe('10px');
        expect(item.padding).toBe('12px');
        expect(item.background).not.toBe(data.card.background);
        expect(item.title).toEqual({ size: '13px', weight: '600' });
        expect(item.rect.left - data.card.rect.left).toBeCloseTo(16, 0);
        expect(data.card.rect.right - item.rect.right).toBeCloseTo(16, 0);
        // Details, Reject, Approve in equal thirds of 32px, the primary at the right edge of the block content.
        expect(item.buttons.map((button) => button.text)).toEqual(['Details', 'Reject', 'Approve']);
        for (const button of item.buttons) {
          expect(button.height).toBeCloseTo(32, 0);
          expect(Math.abs(button.width - item.buttons[0].width)).toBeLessThanOrEqual(1);
        }
        expect(item.buttons[0].right).toBeLessThanOrEqual(item.buttons[1].left + 0.5);
        expect(item.buttons[1].right).toBeLessThanOrEqual(item.buttons[2].left + 0.5);
        expect(item.buttons[2].right).toBeCloseTo(item.rect.right - 12, 0);
        // The status chip sits at the top right of the block.
        expect(item.badge.right).toBeCloseTo(item.rect.right - 12, 0);
        expect(item.badge.top).toBeLessThan(item.buttons[0].top);
      }
      expect(data.overflow).toBeLessThanOrEqual(1);
    });
  }

  for (const [width, theme] of [[373, 'dark'], [560, 'dark'], [560, 'light']]) {
    test(`Approvals header sits on the page, not in a band (board 06) at ${width}px (${theme})`, async ({ page }) => {
      await openBoardPage(page, { fixture: 'approvals', width, theme });
      await page.locator('.openclaw-approval-item').first().waitFor({ state: 'attached' });
      const data = await page.evaluate(() => {
        const box = (element) => element.getBoundingClientRect();
        const pageColumn = document.querySelector('.openclaw-approvals-page');
        const title = pageColumn.querySelector('.openclaw-page-title');
        const toolbar = pageColumn.querySelector('#apr-toolbar');
        const card = pageColumn.querySelector('#apr-list .openclaw-list-card');
        return {
          titleParentIsPage: title.parentElement === pageColumn,
          band: title.closest('.openclaw-card'),
          titleLeft: box(title).left - box(pageColumn).left,
          cardLeft: box(card).left - box(pageColumn).left,
          titleToToolbar: box(toolbar).top - box(title).bottom,
          toolbarToCard: box(card).top - box(toolbar).bottom,
          padding: getComputedStyle(pageColumn).paddingLeft,
        };
      });
      expect(data.titleParentIsPage).toBe(true);
      expect(data.band).toBeNull();
      expect(data.padding).toBe('16px');
      expect(data.titleLeft).toBeCloseTo(16, 0);
      expect(data.cardLeft).toBeCloseTo(16, 0);
      // The title, the filter row and the list card are one 16 px gap column.
      expect(data.titleToToolbar).toBeCloseTo(16, 0);
      expect(data.toolbarToCard).toBeCloseTo(16, 0);
    });
  }

  for (const [width, theme] of [[373, 'dark'], [560, 'dark'], [560, 'light']]) {
    test(`Job Monitor header sits on the page, not in a card (board 06) at ${width}px (${theme})`, async ({ page }) => {
      await openBoardPage(page, { fixture: 'jobs', width, theme });
      const data = await page.evaluate(() => {
        const box = (element) => element.getBoundingClientRect();
        const pageColumn = document.querySelector('.openclaw-jobs-page');
        const title = pageColumn.querySelector('.openclaw-page-title');
        const addRow = pageColumn.querySelector('.openclaw-jobs-add-row');
        const list = pageColumn.querySelector('#openclaw-job-list');
        const field = addRow.querySelector('input');
        const addButton = addRow.querySelector('button');
        const pending = [...list.querySelectorAll('.openclaw-chip')].find((chip) => chip.textContent === 'pending');
        return {
          wrapped: title.closest('.openclaw-section, .openclaw-card') !== null,
          titleLeft: box(title).left - box(pageColumn).left,
          titleToRow: box(addRow).top - box(title).bottom,
          rowToCard: box(list).top - box(addRow).bottom,
          field: { height: box(field).height, right: box(field).right },
          button: { height: box(addButton).height, left: box(addButton).left },
          pendingColor: pending ? getComputedStyle(pending).color : null,
          okColor: getComputedStyle([...list.querySelectorAll('.openclaw-chip')].find((chip) => chip.textContent === 'completed')).color,
        };
      });
      expect(data.wrapped).toBe(false);
      expect(data.titleLeft).toBeCloseTo(16, 0);
      expect(data.titleToRow).toBeCloseTo(16, 0);
      expect(data.rowToCard).toBeCloseTo(16, 0);
      expect(data.field.height).toBeCloseTo(32, 0);
      expect(data.button.height).toBeCloseTo(32, 0);
      expect(data.button.left - data.field.right).toBeCloseTo(8, 0);
      // The in-flight chip is blue (the info ink), not the neutral secondary text and not the green of a finished job.
      expect(data.pendingColor).not.toBeNull();
      expect(data.pendingColor).not.toBe(data.okColor);
    });
  }

  test('Jobs rows sit inside one card with a 16px inset', async ({ page }) => {
    await openBoardPage(page, { fixture: 'jobs', width: 560 });
    const data = await page.evaluate(() => {
      const list = document.querySelector('#openclaw-job-list');
      const rows = [...list.querySelectorAll(':scope > .openclaw-job-row')];
      const box = (element) => element.getBoundingClientRect();
      return {
        card: { radius: getComputedStyle(list).borderTopLeftRadius, padding: getComputedStyle(list).paddingTop, background: getComputedStyle(list).backgroundColor, left: box(list).left, right: box(list).right },
        rows: rows.map((row) => ({ left: box(row).left, right: box(row).right, top: box(row).top, bottom: box(row).bottom, background: getComputedStyle(row).backgroundColor })),
        container: { left: box(list.parentElement).left, right: box(list.parentElement).right },
      };
    });
    expect(data.card.radius).toBe('12px');
    expect(data.card.padding).toBe('16px');
    expect(data.rows).toHaveLength(3);
    for (const row of data.rows) {
      expect(row.left - data.card.left).toBeCloseTo(16, 0);
      expect(data.card.right - row.right).toBeCloseTo(16, 0);
      expect(row.background).not.toBe(data.card.background);
    }
    // 12px between the rows (the card gap), and the card is inset 16px from the page edges.
    expect(data.rows[1].top - data.rows[0].bottom).toBeCloseTo(12, 0);
    expect(data.card.left - data.container.left).toBeCloseTo(16, 0);
    expect(data.container.right - data.card.right).toBeCloseTo(16, 0);
  });

  test('Sized wells keep their own minimum height over the base textarea rule (board 07, Planner negative 56 px)', async ({ page }) => {
    await openBoardPage(page, { fixture: 'planner', width: 560, theme: 'dark' });
    await page.locator('#planner-out-neg').waitFor({ state: 'attached' });
    const data = await page.evaluate(() => {
      // The output cards stay hidden until a plan exists; show them so the wells have a box to measure.
      document.querySelector('#planner-results').style.display = 'block';
      const read = (selector) => {
        const element = document.querySelector(selector);
        const style = getComputedStyle(element);
        return { min: style.minHeight, height: element.getBoundingClientRect().height };
      };
      return { short: read('#planner-out-neg'), long: read('#planner-out-pos') };
    });
    expect(data.short.min).toBe('56px');
    expect(data.short.height).toBeCloseTo(56, 0);
    expect(data.long.min).toBe('92px');
  });

  test('Refiner wells are sized by board 07: goal 72, new positive 92, new negative 56, originals keep their rows', async ({ page }) => {
    await openBoardPage(page, { fixture: 'refiner', width: 560, theme: 'dark' });
    await page.locator('#refiner-issue').waitFor({ state: 'attached' });
    const heights = await page.evaluate(() => {
      // The result cards stay hidden until a refinement exists; show them so the wells have a box to measure.
      document.querySelector('#refiner-results').style.display = 'block';
      const height = (selector) => document.querySelector(selector).getBoundingClientRect().height;
      return { goal: height('#refiner-issue'), newPos: height('#refiner-new-pos'), newNeg: height('#refiner-new-neg'), origPos: height('#refiner-orig-pos'), origNeg: height('#refiner-orig-neg') };
    });
    expect(heights.goal).toBeCloseTo(72, 0);
    expect(heights.newPos).toBeCloseTo(92, 0);
    expect(heights.newNeg).toBeCloseTo(56, 0);
    expect(heights.origPos).toBeGreaterThan(0);
    expect(heights.origNeg).toBeGreaterThan(0);
  });

  // Board 04 and 06 draw every action button with 0 12 side padding. The labels must still fit whole in every column,
  // down to the host's 312 px minimum; if one does not, the finding is a narrow-width rule, not an ellipsis.
  for (const [fixture, selector] of [['library', '.openclaw-asset-actions > button'], ['approvals', '.openclaw-approval-actions button']]) {
    for (const width of [312, 373, 560]) {
      test(`${fixture} action labels fit whole inside 12 px side padding at ${width}px`, async ({ page }) => {
        await openBoardPage(page, { fixture, width, theme: 'dark' });
        await page.locator(selector).first().waitFor({ state: 'attached' });
        const data = await page.evaluate((query) => [...document.querySelectorAll(query)].map((button) => ({
          text: button.textContent.trim(),
          padding: getComputedStyle(button).paddingLeft,
          clipped: button.scrollWidth > button.clientWidth,
        })), selector);
        expect(data.length).toBeGreaterThan(0);
        for (const button of data) {
          expect(button.padding, button.text).toBe('12px');
          expect(button.clipped, `${button.text} must not be clipped`).toBe(false);
        }
      });
    }
  }

  test('Jobs remove is a 32 px key with radius 7 and a drawn 14 px cross, with a 44 px hit area (board 06 :85)', async ({ page }) => {
    await openBoardPage(page, { fixture: 'jobs', width: 560, theme: 'dark' });
    await page.locator('.openclaw-job-row .openclaw-btn-icon').first().waitFor({ state: 'attached' });
    const data = await page.evaluate(() => {
      const button = document.querySelector('.openclaw-job-row .openclaw-btn-icon');
      const style = getComputedStyle(button);
      const box = button.getBoundingClientRect();
      const icon = button.querySelector('svg').getBoundingClientRect();
      return { width: box.width, height: box.height, radius: style.borderTopLeftRadius, icon: { width: icon.width, height: icon.height }, text: button.textContent.trim(), name: button.getAttribute('aria-label') };
    });
    expect(data.width).toBeCloseTo(32, 0);
    expect(data.height).toBeCloseTo(32, 0);
    expect(data.radius).toBe('7px');
    expect(data.icon.width).toBeCloseTo(14, 0);
    expect(data.icon.height).toBeCloseTo(14, 0);
    expect(data.text).toBe('');
    expect(data.name).toBe('Remove');
  });

  test('The running spinner is a 17 px ring with a 2 px stroke, centred in its 20 px box (board 07 :60)', async ({ page }) => {
    await openBoardPage(page, { fixture: 'refiner', width: 560, theme: 'dark' });
    await page.locator('#refiner-loading').waitFor({ state: 'attached' });
    const data = await page.evaluate(() => {
      document.querySelector('#refiner-loading').style.display = 'block';
      const ring = document.querySelector('#refiner-loading .openclaw-progress-ring');
      const style = getComputedStyle(ring);
      // GUARD: the ring spins, and getBoundingClientRect() of a rotating square is its rotated bounding box (about 18.7 px at
      // 6 degrees), so that read is 17 px only before the first frame and fails on a slow runner. offsetWidth and offsetHeight
      // are the layout box, which a transform does not change. Do not go back to getBoundingClientRect() for the ring size.
      return { width: ring.offsetWidth, height: ring.offsetHeight, stroke: style.borderTopWidth, margin: style.marginTop };
    });
    expect(data.width).toBeCloseTo(17, 0);
    expect(data.height).toBeCloseTo(17, 0);
    expect(data.stroke).toBe('2px');
    expect(data.margin).toBe('1.5px');
  });

  for (const [width, theme] of [[560, 'dark'], [560, 'light']]) {
    test(`Refiner wells follow the board type at ${width}px (${theme}): goal well in the page font at 12/16, mono wells 12/18, fixed, preview in the secondary ink`, async ({ page }) => {
      await openBoardPage(page, { fixture: 'refiner', width, theme });
      await page.locator('#refiner-issue').waitFor({ state: 'attached' });
      const data = await page.evaluate(() => {
        const read = (selector) => {
          const style = getComputedStyle(document.querySelector(selector));
          return { font: style.fontFamily, line: style.lineHeight, resize: style.resize, minHeight: style.minHeight, color: style.color };
        };
        const rationale = document.querySelector('.openclaw-markdown-box');
        return {
          goal: read('#refiner-issue'),
          mono: read('#refiner-orig-pos'),
          preview: read('#refiner-stream-preview'),
          label: getComputedStyle(document.querySelector('.openclaw-label')).color,
          rationaleShadow: rationale ? getComputedStyle(rationale).boxShadow : null,
        };
      });
      expect(data.goal.font).not.toBe(data.mono.font);
      expect(data.goal.line).toBe('16px');
      expect(data.mono.line).toBe('18px');
      expect(data.goal.resize).toBe('none');
      expect(data.mono.resize).toBe('none');
      expect(data.preview.minHeight).toBe('72px');
      expect(data.preview.color).not.toBe(data.mono.color);
      if (data.rationaleShadow) expect(data.rationaleShadow).toContain('1px');
    });
  }

  for (const [width, theme] of [[373, 'dark'], [560, 'dark'], [560, 'light']]) {
    test(`Refiner reads as board 07 at ${width}px (${theme}): form cards, one source field with the thumbnail inside, fixed wells, lone primary at the right`, async ({ page }) => {
      await openBoardPage(page, { fixture: 'refiner', width, theme });
      await page.locator('#refiner-img-upload').setInputFiles({
        name: SAMPLE_REFINER_FORM.fileName,
        mimeType: 'image/png',
        buffer: Buffer.from(SAMPLE_REFINER_IMAGE_BASE64, 'base64'),
      });
      await expect(page.locator('#refiner-img-preview')).toBeVisible();
      const data = await page.evaluate(() => {
        const rect = (element) => {
          const box = element.getBoundingClientRect();
          return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
        };
        const cards = [...document.querySelectorAll('.openclaw-card-form')].map((card) => {
          const style = getComputedStyle(card);
          const title = card.querySelector('.openclaw-card-title');
          const titleStyle = getComputedStyle(title);
          return {
            titleText: title.textContent.trim(),
            rect: rect(card),
            padding: style.paddingTop,
            gap: style.rowGap,
            radius: style.borderTopLeftRadius,
            title: { size: titleStyle.fontSize, weight: titleStyle.fontWeight, height: title.getBoundingClientRect().height, border: titleStyle.borderBottomWidth },
          };
        });
        const input = document.querySelector('#refiner-img-upload');
        const thumb = document.querySelector('#refiner-img-preview');
        const run = document.querySelector('#refiner-run-btn');
        const goalCard = run.closest('.openclaw-card-form');
        const goalStyle = getComputedStyle(goalCard);
        const textarea = (id) => {
          const node = document.querySelector(id);
          const style = getComputedStyle(node);
          return { resize: style.resize, family: style.fontFamily };
        };
        const scroll = document.querySelector('.openclaw-scroll-area');
        return {
          cards,
          input: rect(input),
          thumb: { ...rect(thumb), radius: getComputedStyle(thumb).borderTopLeftRadius },
          topmost: document.elementFromPoint(rect(input).left + 40, rect(input).top + 26) === input,
          run: rect(run),
          runBackground: getComputedStyle(run).backgroundImage,
          contentRight: rect(goalCard).right - parseFloat(goalStyle.paddingRight),
          wells: { pos: textarea('#refiner-orig-pos'), neg: textarea('#refiner-orig-neg'), issue: textarea('#refiner-issue') },
          overflow: scroll.scrollWidth - scroll.clientWidth,
        };
      });
      // At idle two cards are drawn (board 07, frame A: Source Context and Goal / Issue). The Refinement card stays in the
      // page, hidden and empty, until a result arrives, so the count reads the rendered cards and a separate check keeps the
      // hidden one from being lost.
      const rendered = data.cards.filter((card) => card.rect.width > 0 && card.rect.height > 0);
      const hiddenCards = data.cards.filter((card) => card.rect.width === 0 && card.rect.height === 0);
      expect(rendered).toHaveLength(2);
      expect(hiddenCards.map((card) => card.titleText)).toEqual(['Refinement']);
      for (const card of rendered) {
        expect(card.padding).toBe('16px');
        expect(card.gap).toBe('12px');
        expect(card.radius).toBe('12px');
        expect(card.title).toMatchObject({ size: '14px', weight: '600', border: '0px' });
        expect(card.title.height).toBeCloseTo(20, 0);
      }
      // The source field is one 52px well and the 40px thumbnail sits inside it, 6px from the top and right edges.
      expect(data.input.height).toBeGreaterThanOrEqual(51.5);
      expect(data.input.height).toBeLessThanOrEqual(53);
      expect(data.thumb.width).toBeCloseTo(40, 0);
      expect(data.thumb.height).toBeCloseTo(40, 0);
      expect(data.thumb.radius).toBe('9px');
      expect(data.thumb.top - data.input.top).toBeCloseTo(6, 0);
      expect(data.input.right - data.thumb.right).toBeCloseTo(6, 0);
      expect(data.topmost, 'the thumbnail does not cover the file button').toBe(true);
      // Wells: fixed, monospace for prompts, regular type for the goal.
      expect(data.wells.pos.resize).toBe('none');
      expect(data.wells.issue.resize).toBe('none');
      expect(data.wells.pos.family.toLowerCase()).toMatch(/mono|consolas|courier/);
      expect(data.wells.issue.family.toLowerCase()).not.toMatch(/mono|consolas|courier/);
      // Refine Prompts is the lone primary button: right edge meets the card content box within 1px.
      expect(Math.abs(data.run.right - data.contentRight)).toBeLessThanOrEqual(1);
      expect(data.runBackground).toContain('gradient');
      expect(data.overflow).toBeLessThanOrEqual(1);
    });
  }

  test('Refiner running state: raised block with ring, chip and a lone Cancel; Refine Prompts stays, disabled, at the right', async ({ page }) => {
    const { releaseRefiner } = await openBoardPage(page, { fixture: 'refiner-running', width: 560, holdRefiner: true });
    await page.locator('#refiner-issue').fill(SAMPLE_REFINER_FORM.issue);
    const idle = await page.locator('#refiner-run-btn').evaluate((node) => ({ face: getComputedStyle(node).backgroundImage, right: node.getBoundingClientRect().right }));
    await page.locator('#refiner-run-btn').click();
    await expect(page.locator('#refiner-loading')).toBeVisible();
    await expect(page.locator('#refiner-run-btn')).toBeVisible();
    await expect(page.locator('#refiner-run-btn')).toBeDisabled();
    const data = await page.evaluate(() => {
      const rect = (element) => {
        const box = element.getBoundingClientRect();
        return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
      };
      const block = document.querySelector('#refiner-loading');
      const blockStyle = getComputedStyle(block);
      const ring = block.querySelector('.openclaw-progress-ring');
      const chip = block.querySelector('.openclaw-chip');
      const cancel = block.querySelector('#refiner-cancel-btn');
      const run = document.querySelector('#refiner-run-btn');
      const card = block.closest('.openclaw-card-form');
      const cardRight = rect(card).right - parseFloat(getComputedStyle(card).paddingRight);
      const blockRight = rect(block).right - parseFloat(blockStyle.paddingRight);
      const ringStyle = getComputedStyle(ring);
      return {
        block: { radius: blockStyle.borderTopLeftRadius, padding: blockStyle.paddingTop, background: blockStyle.backgroundColor, rect: rect(block) },
        card: { background: getComputedStyle(card).backgroundColor, right: cardRight },
        ring: { width: ring.offsetWidth, height: ring.offsetHeight, animation: ringStyle.animationName, arc: ringStyle.borderTopColor, track: ringStyle.borderRightColor },
        chip: { right: rect(chip).right, height: rect(chip).height, text: chip.textContent },
        cancel: { right: rect(cancel).right, width: rect(cancel).width, blockWidth: rect(block).width },
        run: { right: rect(run).right, face: getComputedStyle(run).backgroundImage, disabled: run.disabled },
        blockRight,
        stage: block.querySelector('#refiner-stage').textContent,
        elapsed: block.querySelector('#refiner-elapsed').textContent,
        stream: { resize: getComputedStyle(block.querySelector('#refiner-stream-preview')).resize, minHeight: getComputedStyle(block.querySelector('#refiner-stream-preview')).minHeight },
      };
    });
    expect(data.block.radius).toBe('10px');
    expect(data.block.padding).toBe('12px');
    expect(data.block.background).not.toBe(data.card.background);
    // The board draws a 20 px box holding a ring of 17.1 px outer diameter; the element measured here is the ring.
    expect(data.ring.width).toBeCloseTo(17, 0);
    expect(data.ring.height).toBeCloseTo(17, 0);
    expect(data.ring.animation).toBe('spin');
    expect(data.ring.arc).not.toBe(data.ring.track);
    expect(data.chip.text).toBe('Running');
    expect(data.chip.height).toBeCloseTo(20, 0);
    expect(Math.abs(data.chip.right - data.blockRight)).toBeLessThanOrEqual(1);
    // The lone Cancel is not full width and meets the block content box at the right.
    expect(data.cancel.width).toBeLessThan(data.cancel.blockWidth / 2);
    expect(Math.abs(data.cancel.right - data.blockRight)).toBeLessThanOrEqual(1);
    // Refine Prompts stays where it was, now in the disabled face, and meets the card content box within 1px.
    expect(data.run.disabled).toBe(true);
    expect(data.run.face).not.toBe(idle.face);
    expect(Math.abs(data.run.right - data.card.right)).toBeLessThanOrEqual(1);
    expect(Math.abs(data.run.right - idle.right)).toBeLessThanOrEqual(1);
    expect(data.stream).toEqual({ resize: 'none', minHeight: '72px' });
    releaseRefiner();
    await expect(page.locator('#refiner-run-btn')).toBeEnabled();
    await expect(page.locator('#refiner-loading')).toBeHidden();
  });

  const PAGE_TITLES = [
    ['approvals', 'Approval Requests'], ['jobs', 'Job Monitor'], ['planner', 'Planner'], ['refiner', 'Refiner'], ['variants', 'Variants'],
    ['library', 'Asset Library'], ['explorer', 'Explorer'], ['packs', 'Asset Packs'], ['model-manager', 'Model Manager'], ['png-info', 'PNG Info'],
  ];
  for (const theme of THEMES) {
    test(`every page starts with one 17/22/600 page title in the ${theme} theme`, async ({ page }) => {
      for (const [fixture, word] of PAGE_TITLES) {
        await openBoardPage(page, { fixture, width: 560, theme });
        const title = page.locator('.openclaw-tab-pane.active h2.openclaw-page-title, .openclaw-content h2.openclaw-page-title').first();
        await expect(title, `${fixture} title`).toHaveText(word);
        const style = await title.evaluate((node) => {
          const computed = getComputedStyle(node);
          return { size: computed.fontSize, height: node.getBoundingClientRect().height, weight: computed.fontWeight, spacing: computed.letterSpacing, margin: computed.marginTop, color: computed.color };
        });
        expect(style, fixture).toMatchObject({ size: '17px', weight: '600', margin: '0px' });
        expect(style.height, `${fixture} title height`).toBeCloseTo(22, 0);
        expect(parseFloat(style.spacing), `${fixture} tracking`).toBeCloseTo(-0.17, 1);
      }
    });
  }

  test('disclosure rows are 44px buttons with the chevron first, and expand state follows the click', async ({ page }) => {
    await openBoardPage(page, { fixture: 'settings', width: 560 });
    const header = page.locator('button.openclaw-collapsible-header').first();
    await expect(header).toBeVisible();
    const before = await header.evaluate((element) => ({
      height: element.getBoundingClientRect().height,
      firstIsChevron: element.firstElementChild?.getAttribute('data-disclosure') === 'chevron',
      expanded: element.getAttribute('aria-expanded'),
      fontSize: getComputedStyle(element).fontSize,
      fontWeight: getComputedStyle(element).fontWeight,
    }));
    expect(before.height).toBeCloseTo(44, 0);
    expect(before.firstIsChevron).toBe(true);
    expect(before.fontSize).toBe('14px');
    expect(before.fontWeight).toBe('600');
    await header.click();
    await expect(header).toHaveAttribute('aria-expanded', before.expanded === 'true' ? 'false' : 'true');
  });

  for (const theme of THEMES) {
    test(`the diagnostics block carries the field ring in the ${theme} theme`, async ({ page }) => {
      await openBoardPage(page, { fixture: 'settings', width: 560, theme });
      await page.locator('.openclaw-diag-details').waitFor({ state: 'attached' });
      const shadows = await page.evaluate(() => {
        const details = document.querySelector('.openclaw-diag-details');
        const probe = document.createElement('div');
        probe.style.boxShadow = 'var(--openclaw-shadow-field)';
        details.parentElement.appendChild(probe);
        const expected = getComputedStyle(probe).boxShadow;
        probe.remove();
        return { actual: getComputedStyle(details).boxShadow, expected };
      });
      expect(shadows.expected, `${theme}: the ring token resolves`).not.toBe('none');
      expect(shadows.actual, `${theme}: the block draws the ring`).toBe(shadows.expected);
    });
  }

  test('the file field is a 52px well with a 32px secondary button', async ({ page }) => {
    await openBoardPage(page, { fixture: 'refiner', width: 560 });
    const field = await page.evaluate(() => {
      const input = document.querySelector('#refiner-img-upload');
      const style = getComputedStyle(input);
      const button = getComputedStyle(input, '::file-selector-button');
      return {
        height: input.getBoundingClientRect().height,
        buttonHeight: button.height,
        buttonRadius: button.borderTopLeftRadius,
        buttonImage: button.backgroundImage,
        cursor: style.cursor,
      };
    });
    expect(field.height).toBeGreaterThanOrEqual(51.5);
    expect(field.height).toBeLessThanOrEqual(53);
    expect(field.buttonHeight).toBe('32px');
    expect(field.buttonRadius).toBe('7px');
    expect(field.cursor).toBe('pointer');
  });

  test('Jobs rows: header order, chip tones, 32px remove button with a 44px hit area, equal thumbnails', async ({ page }) => {
    await openBoardPage(page, { fixture: 'jobs', width: 560 });
    const jobs = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.openclaw-job-row')];
      return rows.map((row) => {
        const header = row.querySelector('.openclaw-job-header');
        const [id, chip, remove] = header.children;
        const idRect = id.getBoundingClientRect();
        const chipRect = chip.getBoundingClientRect();
        const removeRect = remove.getBoundingClientRect();
        const after = getComputedStyle(remove, '::after');
        const probeAt = (x, y) => document.elementFromPoint(x, y);
        const centreY = removeRect.top + removeRect.height / 2;
        const thumbs = [...row.querySelectorAll('.openclaw-job-thumb')].map((thumb) => thumb.getBoundingClientRect());
        return {
          text: chip.textContent,
          chipBackground: getComputedStyle(chip).backgroundColor,
          chipHeight: chipRect.height,
          order: idRect.left < chipRect.left && chipRect.left < removeRect.left,
          idFont: getComputedStyle(id).fontFamily,
          removeWidth: removeRect.width,
          removeHeight: removeRect.height,
          hitWidth: after.width,
          hitHeight: after.height,
          insideHit: probeAt(removeRect.left - 4, centreY) === remove,
          outsideHit: probeAt(removeRect.left - 9, centreY) === remove,
          rowBackground: getComputedStyle(row).backgroundColor,
          rowRadius: getComputedStyle(row).borderTopLeftRadius,
          thumbWidths: thumbs.map((rect) => rect.width),
          thumbHeights: thumbs.map((rect) => rect.height),
        };
      });
    });
    expect(jobs.map((job) => job.text)).toEqual(['completed', 'pending', 'error']);
    for (const job of jobs) {
      expect(job.order).toBe(true);
      expect(job.chipHeight).toBeCloseTo(20, 0);
      expect(job.idFont.toLowerCase()).toMatch(/mono|consolas|courier/);
      expect(job.removeWidth).toBeCloseTo(32, 0);
      expect(job.removeHeight).toBeCloseTo(32, 0);
      expect(job.hitWidth).toBe('44px');
      expect(job.hitHeight).toBe('44px');
      expect(job.insideHit, 'a point 4px outside the button still hits it').toBe(true);
      expect(job.outsideHit, 'a point 9px outside no longer hits it').toBe(false);
      expect(job.rowRadius).toBe('10px');
    }
    expect(new Set(jobs.map((job) => job.chipBackground)).size, 'completed, pending and error chips differ').toBe(3);
    const thumbs = jobs[0];
    expect(thumbs.thumbWidths).toHaveLength(3);
    for (const width of thumbs.thumbWidths) expect(Math.abs(width - thumbs.thumbWidths[0])).toBeLessThanOrEqual(1);
    thumbs.thumbWidths.forEach((width, index) => expect(Math.abs(width - thumbs.thumbHeights[index])).toBeLessThanOrEqual(1));
  });

  test('Parameter Lab: dimension block pair and corner button, 18px chip remove, run rows and status tones', async ({ page }) => {
    await openBoardPage(page, { fixture: 'parameter-lab', width: 560 });
    await buildParameterLabPlan(page);
    const lab = await page.evaluate(() => {
      const block = document.querySelector('.openclaw-lab-dim-row');
      const blockRect = block.getBoundingClientRect();
      const [nodeGroup, widgetGroup] = block.querySelectorAll(':scope > .openclaw-form-group.narrow');
      const values = block.querySelector(':scope > .openclaw-form-group.wide');
      const remove = block.querySelector(':scope > .remove-dim');
      const removeRect = remove.getBoundingClientRect();
      const nodeRect = nodeGroup.getBoundingClientRect();
      const widgetRect = widgetGroup.getBoundingClientRect();
      const valuesRect = values.getBoundingClientRect();
      const chipRemove = block.querySelector('.dim-value-chips .chip-rm');
      const chipRect = chipRemove ? chipRemove.getBoundingClientRect() : null;
      const firstRun = document.querySelector('.openclaw-lab-run-item');
      const replay = firstRun.querySelector('.replay-run').getBoundingClientRect();
      const status = firstRun.querySelector('.run-status');
      return {
        blockRadius: getComputedStyle(block).borderTopLeftRadius,
        blockPadding: getComputedStyle(block).paddingTop,
        pairWidthDifference: Math.abs(nodeRect.width - widgetRect.width),
        pairSameRow: Math.abs(nodeRect.top - widgetRect.top) <= 1,
        valuesBelow: valuesRect.top > nodeRect.bottom - 1,
        valuesSpan: Math.abs(valuesRect.width - (widgetRect.right - nodeRect.left)),
        removeSize: [removeRect.width, removeRect.height],
        removeCorner: [blockRect.right - removeRect.right, removeRect.top - blockRect.top],
        removeHit: [getComputedStyle(remove, '::after').width, getComputedStyle(remove, '::after').height],
        chipRemoveSize: chipRect ? [chipRect.width, chipRect.height] : null,
        replaySize: [replay.width, replay.height],
        statusText: status.textContent,
        statusDot: getComputedStyle(status, '::before').width,
        statusHeight: status.getBoundingClientRect().height,
        runRadius: getComputedStyle(firstRun).borderTopLeftRadius,
        runTracks: getComputedStyle(firstRun).gridTemplateColumns.split(' ').length,
      };
    });
    expect(lab.blockRadius).toBe('10px');
    expect(lab.blockPadding).toBe('12px');
    expect(lab.pairWidthDifference).toBeLessThanOrEqual(1);
    expect(lab.pairSameRow).toBe(true);
    expect(lab.valuesBelow).toBe(true);
    expect(lab.valuesSpan).toBeLessThanOrEqual(1);
    expect(lab.removeSize[0]).toBeCloseTo(32, 0);
    expect(lab.removeSize[1]).toBeCloseTo(32, 0);
    expect(lab.removeCorner[0]).toBeCloseTo(12, 0);
    expect(lab.removeCorner[1]).toBeCloseTo(12, 0);
    expect(lab.removeHit).toEqual(['44px', '44px']);
    // The built plan always carries value chips (two per dimension), so this check never skips.
    expect(lab.chipRemoveSize).toEqual([18, 18]);
    expect(lab.runTracks, 'the run row keeps the four tracks of the board in the host layout too').toBe(4);
    expect(lab.replaySize[0]).toBeCloseTo(32, 0);
    expect(lab.statusDot).toBe('6px');
    expect(lab.statusHeight).toBeCloseTo(20, 0);
    expect(lab.runRadius).toBe('10px');
  });

  // Parameter Lab, board 13. The viewport is 1280 px wide at every sidebar width, so no viewport media query can decide the
  // result: the four actions must be a 2 x 2 grid because of the base rule alone.
  for (const width of [373, 560, 600, 800]) {
    test(`Parameter Lab header at ${width}px: page title, description and a 2 x 2 action grid with whole labels`, async ({ page }) => {
      await openBoardPage(page, { fixture: 'parameter-lab', width });
      const data = await page.evaluate(() => {
        const rect = (element) => {
          const box = element.getBoundingClientRect();
          return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
        };
        const header = document.querySelector('.openclaw-lab-header');
        const headerStyle = getComputedStyle(header);
        const title = header.querySelector('h2.openclaw-page-title');
        const titleStyle = getComputedStyle(title);
        const description = header.querySelector('.openclaw-lab-title-wrap > p');
        const descriptionStyle = getComputedStyle(description);
        const actions = header.querySelector('.openclaw-lab-actions');
        const actionsStyle = getComputedStyle(actions);
        const buttons = [...actions.querySelectorAll('button')];
        const container = document.querySelector('.openclaw-lab-container');
        const containerStyle = getComputedStyle(container);
        return {
          wideViewport: window.innerWidth > 820 && !window.matchMedia('(max-width: 820px)').matches,
          header: { background: headerStyle.backgroundColor, shadow: headerStyle.boxShadow, padding: headerStyle.paddingTop, direction: headerStyle.flexDirection },
          title: { size: titleStyle.fontSize, weight: titleStyle.fontWeight, lineHeight: titleStyle.lineHeight, text: title.textContent },
          description: { size: descriptionStyle.fontSize, lineHeight: descriptionStyle.lineHeight, color: descriptionStyle.color, text: description.textContent },
          titleToActions: rect(actions).top - rect(description).bottom,
          containerPadding: [containerStyle.paddingLeft, containerStyle.paddingTop],
          columns: actionsStyle.gridTemplateColumns.split(' ').length,
          gaps: [actionsStyle.columnGap, actionsStyle.rowGap],
          separators: actions.querySelectorAll('.openclaw-separator').length,
          actions: rect(actions),
          buttons: buttons.map((button) => {
            const label = button.querySelector('.openclaw-lab-action-label');
            const icon = button.querySelector('.openclaw-lab-action-icon svg');
            return {
              id: button.id,
              rect: rect(button),
              label: label.textContent.trim(),
              labelWhole: label.scrollWidth <= label.clientWidth,
              icon: icon ? [icon.getBoundingClientRect().width, icon.getBoundingClientRect().height] : null,
              pressed: button.getAttribute('aria-pressed'),
            };
          }),
        };
      });
      expect(data.wideViewport, 'the window is wider than any viewport media query').toBe(true);
      expect(data.header).toEqual({ background: 'rgba(0, 0, 0, 0)', shadow: 'none', padding: '0px', direction: 'column' });
      expect(data.title).toEqual({ size: '17px', weight: '600', lineHeight: '22px', text: 'Parameter Lab' });
      expect(data.description).toEqual({ size: '13px', lineHeight: '18px', color: 'rgb(195, 198, 207)', text: 'Build bounded sweeps and compare model variants directly from canvas.' });
      expect(data.titleToActions).toBeCloseTo(16, 0);
      expect(data.columns).toBe(2);
      expect(data.gaps).toEqual(['8px', '8px']);
      expect(data.separators).toBe(0);
      expect(data.buttons.map((button) => button.id)).toEqual(['lab-history', 'lab-compare-models', 'lab-add-dim', 'lab-generate']);
      expect(data.buttons.map((button) => button.label)).toEqual(['History', 'Compare Models', '+ Dimension', 'Generate Plan']);
      const [history, compare, addDimension, generate] = data.buttons;
      // Two rows of two, equal widths, 8px between, every edge inside the action grid (L4: nothing pokes out).
      expect(Math.abs(history.rect.top - compare.rect.top)).toBeLessThanOrEqual(1);
      expect(Math.abs(addDimension.rect.top - generate.rect.top)).toBeLessThanOrEqual(1);
      expect(addDimension.rect.top - history.rect.bottom).toBeCloseTo(8, 0);
      expect(compare.rect.left - history.rect.right).toBeCloseTo(8, 0);
      for (const button of data.buttons) {
        expect(Math.abs(button.rect.width - history.rect.width), `${button.id} width`).toBeLessThanOrEqual(1);
        expect(button.rect.height, `${button.id} height`).toBeCloseTo(32, 0);
        expect(button.labelWhole, `${button.id} label is whole`).toBe(true);
        expect(button.icon, `${button.id} icon`).toEqual([16, 16]);
        expect(button.pressed).toBe('false');
        expect(button.rect.left).toBeGreaterThanOrEqual(data.actions.left - 1);
        expect(button.rect.right).toBeLessThanOrEqual(data.actions.right + 1);
      }
    });
  }

  for (const theme of THEMES) {
    test(`Parameter Lab (${theme}): the generated plan's action is the selected key; cards, Values pair, chips and the experiment row read as the board`, async ({ page }) => {
      await openBoardPage(page, { fixture: 'parameter-lab', width: 560, theme });
      await buildParameterLabPlan(page);
      const data = await page.evaluate(() => {
        const rect = (element) => {
          const box = element.getBoundingClientRect();
          return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
        };
        const style = (element, pseudo) => getComputedStyle(element, pseudo);
        const buttons = [...document.querySelectorAll('.openclaw-lab-actions button')].map((button) => {
          const computed = style(button);
          return { id: button.id, pressed: button.getAttribute('aria-pressed'), weight: computed.fontWeight, shadow: computed.boxShadow, face: computed.backgroundImage };
        });
        const cards = [...document.querySelectorAll('.openclaw-lab-card')].map((card) => {
          const computed = style(card);
          const head = card.querySelector('.openclaw-lab-card-head');
          const headStyle = style(head);
          const title = head.querySelector('.openclaw-card-title');
          const meta = head.querySelector('.openclaw-lab-meta');
          return {
            rect: rect(card),
            padding: computed.paddingTop,
            gap: computed.rowGap,
            radius: computed.borderTopLeftRadius,
            head: { align: headStyle.alignItems, border: headStyle.borderBottomWidth, titleText: title.textContent, titleSize: style(title).fontSize, titleWeight: style(title).fontWeight, titleLine: style(title).lineHeight, metaText: meta.textContent, metaSize: style(meta).fontSize, metaLine: style(meta).lineHeight, metaColor: style(meta).color },
          };
        });
        const refresh = document.querySelector('#lab-refresh-graph');
        const refreshStyle = style(refresh);
        const dimensions = cards[0].rect;
        const refreshIcon = refresh.querySelector('svg');
        const values = document.querySelector('.openclaw-lab-dim-row .dynamic-values');
        const pair = [...values.querySelectorAll(':scope > .dim-value-controls > select, :scope > .dim-value-controls > input')];
        const chips = [...values.querySelectorAll('.dim-value-chips > .openclaw-chip')];
        const chip = chips[0];
        const chipStyle = style(chip);
        const planHeader = document.querySelector('.openclaw-lab-plan-header');
        const planStyle = style(planHeader);
        const planTitle = planHeader.querySelector('h4');
        const planCount = planHeader.querySelector('.openclaw-lab-meta');
        const run = planHeader.querySelector('#lab-run-all');
        const planCard = planHeader.closest('.openclaw-lab-card');
        return {
          buttons,
          cards,
          refresh: { rect: rect(refresh), color: refreshStyle.color, display: refreshStyle.display, iconGap: (() => { const range = document.createRange(); range.selectNodeContents([...refresh.childNodes].find((node) => node.nodeType === 3)); return range.getBoundingClientRect().left - refreshIcon.getBoundingClientRect().right; })(), icon: refreshIcon ? [refreshIcon.getBoundingClientRect().width, refreshIcon.getBoundingClientRect().height] : null, text: refresh.textContent.trim(), cardRight: dimensions.right - parseFloat(style(document.querySelector('.openclaw-lab-card')).paddingRight) },
          values: {
            label: values.querySelector(':scope > label').getBoundingClientRect().bottom,
            pair: pair.map((node) => ({ tag: node.tagName, ...rect(node) })),
            chipsTop: rect(values.querySelector('.dim-value-chips')).top,
            chips: chips.length,
            chip: { height: chip.getBoundingClientRect().height, radius: chipStyle.borderTopLeftRadius, size: chipStyle.fontSize, family: chipStyle.fontFamily, weight: chipStyle.fontWeight, dot: style(chip, '::before').display, remove: [chip.querySelector('.chip-rm').getBoundingClientRect().width, chip.querySelector('.chip-rm').getBoundingClientRect().height], cross: chip.querySelector('.chip-rm svg').getBoundingClientRect().width },
          },
          plan: {
            background: planStyle.backgroundColor,
            padding: planStyle.paddingTop,
            title: { text: planTitle.textContent, size: style(planTitle).fontSize, weight: style(planTitle).fontWeight },
            count: { text: planCount.textContent, size: style(planCount).fontSize, grow: style(planCount).flexGrow },
            run: { rect: rect(run), face: style(run).backgroundImage, text: run.textContent },
            contentRight: rect(planCard).right - parseFloat(style(planCard).paddingRight),
            buttons: planHeader.querySelectorAll('button').length,
          },
          overflow: (() => { const scroll = document.querySelector('.openclaw-lab-main'); return scroll.scrollWidth - scroll.clientWidth; })(),
        };
      });
      // Generate Plan is the selected key: the selected segment face, the accent ring and weight 600; the others stay plain.
      const ring = theme === 'dark' ? 'rgb(110, 168, 255)' : 'rgb(26, 86, 196)';
      const selectedFace = theme === 'dark' ? ['#52545d', '#3c3e45'] : ['#ffffff', '#e6e8ed'];
      for (const button of data.buttons) {
        const selected = button.id === 'lab-generate';
        expect(button.pressed, `${button.id} aria-pressed`).toBe(selected ? 'true' : 'false');
        expect(button.shadow.includes(ring), `${button.id} ring`).toBe(selected);
        expect(button.weight, `${button.id} weight`).toBe(selected ? '600' : '500');
        if (selected) expect(rgbStops(button.face)).toEqual(selectedFace.map(hexToRgb));
      }
      // Cards: 16 padding, 12 gap, radius 12; the head is a baseline row without an underline.
      expect(data.cards).toHaveLength(2);
      const metaColor = theme === 'dark' ? 'rgb(195, 198, 207)' : 'rgb(74, 77, 85)';
      for (const card of data.cards) {
        expect(card.padding).toBe('16px');
        expect(card.gap).toBe('12px');
        expect(card.radius).toBe('12px');
        expect(card.head).toMatchObject({ align: 'baseline', border: '0px', titleSize: '14px', titleWeight: '600', titleLine: '20px', metaSize: '11px', metaLine: '14px', metaColor });
      }
      expect(data.cards.map((card) => [card.head.titleText, card.head.metaText])).toEqual([['Dimensions', '2 configured'], ['Plan & Results', 'Live status']]);
      // Refresh Options at the right edge of the card content, light blue ink, 32px tall, 14px line icon.
      expect(data.refresh.text).toBe('Refresh Options');
      expect(Math.abs(data.refresh.rect.right - data.refresh.cardRight)).toBeLessThanOrEqual(1);
      expect(data.refresh.rect.height).toBeCloseTo(32, 0);
      expect(data.refresh.icon).toEqual([14, 14]);
      // The icon and the label are 6px apart: the button is an inline flex box, so its gap applies (board 13 frame A).
      // The button is a flex item of the toolbar, so its computed display is blockified (inline-flex reads as flex).
      expect(['inline-flex', 'flex']).toContain(data.refresh.display);
      expect(data.refresh.iconGap).toBeCloseTo(6, 0);
      expect(data.refresh.color).toBe(theme === 'dark' ? 'rgb(141, 188, 255)' : 'rgb(26, 86, 196)');
      // Values: option select and custom field side by side, equal width, 32px; the chips come below.
      const [select, field] = data.values.pair;
      expect([select.tag, field.tag]).toEqual(['SELECT', 'INPUT']);
      expect(Math.abs(select.top - field.top)).toBeLessThanOrEqual(1);
      expect(Math.abs(select.width - field.width)).toBeLessThanOrEqual(1);
      expect(field.left - select.right).toBeCloseTo(8, 0);
      expect(select.height).toBeCloseTo(32, 0);
      expect(field.height).toBeCloseTo(32, 0);
      expect(select.top - data.values.label).toBeCloseTo(6, 0);
      expect(data.values.chipsTop).toBeGreaterThan(select.bottom);
      expect(data.values.chips).toBe(2);
      expect(data.values.chip).toMatchObject({ radius: '12px', size: '11px', weight: '400', dot: 'none', remove: [18, 18], cross: 10 });
      expect(data.values.chip.height).toBeCloseTo(24, 0);
      expect(data.values.chip.family.toLowerCase()).toMatch(/mono|consolas|courier/);
      // The experiment row: plain (no block), 13/600 title, 11px count that takes the free space, one primary button at the right.
      expect(data.plan.background).toBe('rgba(0, 0, 0, 0)');
      expect(data.plan.padding).toBe('0px');
      expect(data.plan.title.text).toMatch(/^Experiment: [0-9a-f]{8}$/);
      expect(data.plan.title).toMatchObject({ size: '13px', weight: '600' });
      expect(data.plan.count).toEqual({ text: '4 Runs', size: '11px', grow: '1' });
      expect(data.plan.buttons).toBe(1);
      expect(data.plan.run.text).toBe('Run Experiment');
      expect(rgbStops(data.plan.run.face)).toEqual(['#2c6ceb', '#1b52c9'].map(hexToRgb));
      expect(Math.abs(data.plan.run.rect.right - data.plan.contentRight)).toBeLessThanOrEqual(1);
      expect(data.overflow).toBeLessThanOrEqual(1);
    });
  }

  // PNG Info, board 03 frame A. The window is 1280 px wide at every sidebar width, so only the sidebar's own width decides.
  for (const width of [373, 560, 600, 800]) {
    for (const theme of THEMES) {
      test(`PNG Info at ${width}px (${theme}): title block, two equal 340px columns, centred drop zone stack, status chip; then stacked prompt cards and the Parameters grid`, async ({ page }) => {
        await openBoardPage(page, { fixture: 'png-info', width, theme });
        const read = () => page.evaluate(() => {
          const rect = (element) => {
            const box = element.getBoundingClientRect();
            return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
          };
          const style = (element, pseudo) => getComputedStyle(element, pseudo);
          const page = document.querySelector('.openclaw-pnginfo-page');
          const head = page.querySelector('.openclaw-pnginfo-head');
          const title = head.querySelector('h2.openclaw-page-title');
          const description = head.querySelector('.openclaw-note');
          const zone = document.querySelector('#pnginfo-dropzone');
          const card = document.querySelector('.openclaw-pnginfo-preview-card');
          const icon = zone.querySelector(':scope > svg');
          const zoneTitle = zone.querySelector('.openclaw-pnginfo-dropzone-title');
          const hint = zone.querySelector('.openclaw-pnginfo-dropzone-copy');
          const choose = zone.querySelector('#pnginfo-select-btn');
          const status = document.querySelector('#pnginfo-status');
          const label = card.querySelector('.openclaw-section-header');
          const cardStyle = style(card);
          const zoneRect = rect(zone);
          const stack = [icon, zoneTitle, hint, choose].map(rect);
          const scroll = document.querySelector('.openclaw-scroll-area');
          return {
            head: { titleSize: style(title).fontSize, titleWeight: style(title).fontWeight, titleLine: style(title).lineHeight, descSize: style(description).fontSize, descLine: style(description).lineHeight, descColor: style(description).color, descBackground: style(description).backgroundColor, gap: rect(description).top - rect(title).bottom, toColumns: rect(zone).top - rect(description).bottom },
            zone: { rect: zoneRect, background: style(zone).backgroundColor, border: style(zone).borderTopWidth, shadow: style(zone).boxShadow, titleSize: style(zoneTitle).fontSize, titleWeight: style(zoneTitle).fontWeight, hintSize: style(hint).fontSize, hintColor: style(hint).color, iconSize: [rect(icon).width, rect(icon).height], iconColor: style(icon).color },
            centres: stack.map((box) => box.left + box.width / 2 - (zoneRect.left + zoneRect.width / 2)),
            stackOrder: stack.map((box) => box.top),
            stackGaps: [stack[1].top - stack[0].bottom, stack[2].top - stack[1].bottom, stack[3].top - stack[2].bottom],
            verticalSlack: [stack[0].top - zoneRect.top, zoneRect.bottom - stack[3].bottom],
            choose: { height: rect(choose).height, face: style(choose).backgroundImage },
            card: { rect: rect(card), padding: cardStyle.paddingTop, gap: cardStyle.rowGap, radius: cardStyle.borderTopLeftRadius },
            status: { text: status.textContent, rect: rect(status), height: rect(status).height, color: style(status).color, dot: style(status, '::before').width },
            label: { text: label.textContent, left: rect(label).left, size: style(label).fontSize, weight: style(label).fontWeight },
            contentRight: rect(card).right - parseFloat(cardStyle.paddingRight),
            contentLeft: rect(card).left + parseFloat(cardStyle.paddingLeft),
            overflow: scroll.scrollWidth - scroll.clientWidth,
          };
        });
        const idle = await read();
        expect(idle.head).toMatchObject({ titleSize: '17px', titleWeight: '600', titleLine: '22px', descSize: '13px', descLine: '18px', descBackground: 'rgba(0, 0, 0, 0)' });
        expect(idle.head.descColor).toBe(theme === 'dark' ? 'rgb(195, 198, 207)' : 'rgb(74, 77, 85)');
        expect(idle.head.gap).toBeCloseTo(4, 0);
        expect(idle.head.toColumns).toBeCloseTo(16, 0);
        // Two equal columns of 340px, 12px apart, on one row.
        expect(idle.zone.rect.height).toBeCloseTo(340, 0);
        expect(idle.card.rect.height).toBeCloseTo(340, 0);
        expect(Math.abs(idle.zone.rect.width - idle.card.rect.width)).toBeLessThanOrEqual(1);
        expect(Math.abs(idle.zone.rect.top - idle.card.rect.top)).toBeLessThanOrEqual(1);
        expect(idle.card.rect.left - idle.zone.rect.right).toBeCloseTo(12, 0);
        // The drop zone is a well with a hairline ring (no dashed border) and a centred stack ending in the primary button.
        expect(idle.zone.background).toBe(theme === 'dark' ? 'rgb(16, 17, 20)' : 'rgb(255, 255, 255)');
        expect(idle.zone.border).toBe('0px');
        expect(idle.zone.shadow).toContain(theme === 'dark' ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.16)');
        expect(idle.zone.iconSize).toEqual([28, 28]);
        expect(idle.zone.titleSize).toBe('14px');
        expect(idle.zone.titleWeight).toBe('600');
        expect(idle.zone.hintSize).toBe('12px');
        for (const offset of idle.centres) expect(Math.abs(offset)).toBeLessThanOrEqual(1);
        expect(idle.stackOrder).toEqual([...idle.stackOrder].sort((left, right) => left - right));
        expect(idle.stackGaps[0]).toBeCloseTo(10, 0);
        expect(idle.stackGaps[1]).toBeCloseTo(10, 0);
        expect(idle.stackGaps[2]).toBeCloseTo(10, 0);
        expect(Math.abs(idle.verticalSlack[0] - idle.verticalSlack[1])).toBeLessThanOrEqual(2);
        expect(idle.choose.height).toBeCloseTo(32, 0);
        expect(rgbStops(idle.choose.face)).toEqual(['#2c6ceb', '#1b52c9'].map(hexToRgb));
        // The Preview header: label at the left, the status chip at the right edge of the card content.
        expect(idle.card.padding).toBe('16px');
        expect(idle.card.gap).toBe('12px');
        expect(idle.card.radius).toBe('12px');
        expect(idle.label).toMatchObject({ text: 'Preview', size: '12px', weight: '500' });
        expect(Math.abs(idle.label.left - idle.contentLeft)).toBeLessThanOrEqual(1);
        expect(idle.status.text).toBe('Idle');
        expect(idle.status.height).toBeCloseTo(20, 0);
        expect(Math.abs(idle.status.rect.right - idle.contentRight)).toBeLessThanOrEqual(1);
        expect(idle.status.dot).toBe('6px');
        expect(idle.overflow).toBeLessThanOrEqual(1);

        await page.evaluate((base64) => {
          const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
          const file = new File([bytes], 'sample.png', { type: 'image/png' });
          const transfer = new DataTransfer();
          transfer.items.add(file);
          document.querySelector('#pnginfo-dropzone').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
        }, SAMPLE_PNG_BASE64);
        await expect(page.locator('#pnginfo-status')).toHaveText('Metadata ready');
        await expect(page.locator('#pnginfo-preview-image')).toBeVisible();
        const done = await page.evaluate(() => {
          const rect = (element) => {
            const box = element.getBoundingClientRect();
            return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
          };
          const style = (element) => getComputedStyle(element);
          const status = document.querySelector('#pnginfo-status');
          const card = document.querySelector('.openclaw-pnginfo-preview-card');
          const image = document.querySelector('#pnginfo-preview-image');
          const prompts = [...document.querySelectorAll('#pnginfo-positive > .openclaw-card, #pnginfo-negative > .openclaw-card')];
          const promptData = prompts.map((promptCard) => {
            const copy = promptCard.querySelector('.openclaw-pnginfo-card-header > .openclaw-btn');
            const pre = promptCard.querySelector('.openclaw-pnginfo-pre');
            const label = promptCard.querySelector('.openclaw-section-header');
            return { rect: rect(promptCard), padding: style(promptCard).paddingTop, gap: style(promptCard).rowGap, copy: { text: copy.textContent, rect: rect(copy), color: style(copy).color, height: rect(copy).height }, label: { text: label.textContent, left: rect(label).left }, pre: { size: style(pre).fontSize, line: style(pre).lineHeight, family: style(pre).fontFamily, radius: style(pre).borderTopLeftRadius, padding: style(pre).paddingTop, background: style(pre).backgroundColor, color: style(pre).color }, contentRight: rect(promptCard).right - parseFloat(style(promptCard).paddingRight), contentLeft: rect(promptCard).left + parseFloat(style(promptCard).paddingLeft) };
          });
          const summary = document.querySelector('#pnginfo-summary-card');
          const grid = summary.querySelector('.openclaw-pnginfo-grid');
          const keys = [...grid.querySelectorAll('.openclaw-pnginfo-grid-key')];
          const values = [...grid.querySelectorAll('.openclaw-pnginfo-grid-value')];
          const seed = values.find((node) => node.dataset.mono !== undefined);
          const page = document.querySelector('.openclaw-pnginfo-page');
          return {
            status: { text: status.textContent, color: style(status).color, background: style(status).backgroundColor },
            image: rect(image),
            cardContent: { top: rect(card).top + parseFloat(style(card).paddingTop), bottom: rect(card).bottom - parseFloat(style(card).paddingBottom), left: rect(card).left + parseFloat(style(card).paddingLeft), right: rect(card).right - parseFloat(style(card).paddingRight) },
            cardHeight: rect(card).height,
            prompts: promptData,
            pageContent: { left: rect(page).left, right: rect(page).right },
            summary: { rect: rect(summary), padding: style(summary).paddingTop, label: summary.querySelector('.openclaw-section-header').textContent, columns: style(grid).gridTemplateColumns.split(' '), rowGap: style(grid).rowGap, keyLefts: keys.map((node) => Math.round(rect(node).left)), valueLefts: values.map((node) => Math.round(rect(node).left)), keyColor: style(keys[0]).color, valueColor: style(values[0]).color, seedFamily: seed ? style(seed).fontFamily : null, seedText: seed ? seed.textContent : null, rowTops: keys.map((node) => Math.round(rect(node).top)) },
          };
        });
        expect(done.status.text).toBe('Metadata ready');
        expect(done.status.color).toBe(theme === 'dark' ? 'rgb(62, 207, 142)' : done.status.color);
        expect(done.status.background).not.toBe('rgba(0, 0, 0, 0)');
        // The loaded image fills the card below the header and never grows the card past its 340px.
        expect(done.cardHeight).toBeCloseTo(340, 0);
        expect(done.image.top).toBeGreaterThanOrEqual(done.cardContent.top);
        expect(done.image.bottom).toBeLessThanOrEqual(done.cardContent.bottom + 1);
        expect(done.image.left).toBeGreaterThanOrEqual(done.cardContent.left - 1);
        expect(done.image.right).toBeLessThanOrEqual(done.cardContent.right + 1);
        // Prompt and Negative prompt: full-width cards stacked 12px apart, label left and Copy at the right edge.
        expect(done.prompts).toHaveLength(2);
        const [positive, negative] = done.prompts;
        expect(positive.label.text).toBe('Prompt');
        expect(negative.label.text).toBe('Negative Prompt');
        expect(negative.rect.top - positive.rect.bottom).toBeCloseTo(12, 0);
        for (const promptCard of done.prompts) {
          expect(Math.abs(promptCard.rect.width - done.pageContent.right + done.pageContent.left)).toBeLessThanOrEqual(1);
          expect(promptCard.padding).toBe('16px');
          expect(promptCard.gap).toBe('12px');
          expect(promptCard.copy.text).toBe('Copy');
          expect(promptCard.copy.height).toBeCloseTo(28, 0);
          expect(promptCard.copy.color).toBe(theme === 'dark' ? 'rgb(141, 188, 255)' : 'rgb(26, 86, 196)');
          expect(Math.abs(promptCard.copy.rect.right - promptCard.contentRight)).toBeLessThanOrEqual(1);
          expect(Math.abs(promptCard.label.left - promptCard.contentLeft)).toBeLessThanOrEqual(1);
          expect(promptCard.pre).toMatchObject({ size: '12px', line: '18px', radius: '9px', padding: '12px' });
          expect(promptCard.pre.family.toLowerCase()).toMatch(/mono|consolas|courier/);
        }
        // Parameters: a 120px key column, the values start 120px after the keys, 8px between rows, Seed in monospace.
        expect(done.summary.label).toBe('Parameters');
        expect(done.summary.padding).toBe('16px');
        expect(done.summary.columns[0]).toBe('120px');
        expect(done.summary.rowGap).toBe('8px');
        expect(new Set(done.summary.keyLefts).size).toBe(1);
        expect(new Set(done.summary.valueLefts).size).toBe(1);
        expect(done.summary.valueLefts[0] - done.summary.keyLefts[0]).toBe(120);
        expect(done.summary.seedText).toBe('1284503371');
        expect(done.summary.seedFamily.toLowerCase()).toMatch(/mono|consolas|courier/);
        expect(done.summary.keyColor).toBe(theme === 'dark' ? 'rgb(154, 158, 169)' : 'rgb(85, 89, 98)');
        for (let index = 1; index < done.summary.rowTops.length; index += 1) {
          expect(done.summary.rowTops[index]).toBeGreaterThan(done.summary.rowTops[index - 1]);
        }
      });
    }
  }

  // Planner, board 04. The window is 1280 px wide at every sidebar width.
  for (const width of [373, 560, 800]) {
    for (const theme of THEMES) {
      test(`Planner at ${width}px (${theme}): form card, labelled 32px fields, fixed requirements well, Plan Generation alone at the right`, async ({ page }) => {
        await openBoardPage(page, { fixture: 'planner', width, theme });
        const data = await page.evaluate(() => {
          const rect = (element) => {
            const box = element.getBoundingClientRect();
            return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
          };
          const style = (element) => getComputedStyle(element);
          const pageTitle = document.querySelector('h2.openclaw-page-title');
          const card = document.querySelector('.openclaw-card-form');
          const cardStyle = style(card);
          const title = card.querySelector('.openclaw-card-title');
          const groups = [...card.querySelectorAll('.openclaw-grid-2 > .openclaw-input-group')];
          const fields = groups.map((group) => group.querySelector('select, input'));
          const labels = groups.map((group) => group.querySelector('label'));
          const reqs = document.querySelector('#planner-reqs');
          const reqsStyle = style(reqs);
          const run = document.querySelector('#planner-run-btn');
          const scroll = document.querySelector('.openclaw-scroll-area');
          return {
            pageTitle: { size: style(pageTitle).fontSize, weight: style(pageTitle).fontWeight },
            card: { padding: cardStyle.paddingTop, gap: cardStyle.rowGap, radius: cardStyle.borderTopLeftRadius, rect: rect(card), contentRight: rect(card).right - parseFloat(cardStyle.paddingRight) },
            title: { text: title.textContent, size: style(title).fontSize, weight: style(title).fontWeight, line: style(title).lineHeight, border: style(title).borderBottomWidth },
            fields: fields.map((field) => ({ tag: field.tagName, rect: rect(field) })),
            labels: labels.map((label) => ({ text: label.textContent, size: style(label).fontSize, weight: style(label).fontWeight, bottom: rect(label).bottom })),
            reqs: { height: rect(reqs).height, resize: reqsStyle.resize, family: reqsStyle.fontFamily, padding: reqsStyle.paddingTop + ' ' + reqsStyle.paddingLeft },
            run: { rect: rect(run), face: style(run).backgroundImage, display: style(run).display, text: run.textContent },
            siblings: run.parentElement.children.length,
            loadingDisplay: style(document.querySelector('#planner-loading')).display,
            resultsDisplay: style(document.querySelector('#planner-results')).display,
            overflow: scroll.scrollWidth - scroll.clientWidth,
          };
        });
        expect(data.pageTitle).toEqual({ size: '17px', weight: '600' });
        expect(data.card).toMatchObject({ padding: '16px', gap: '12px', radius: '12px' });
        expect(data.title).toEqual({ text: 'Generation Goal', size: '14px', weight: '600', line: '20px', border: '0px' });
        // Profile and Style: two equal 32px fields on one row, 12px apart, each under its 12/500 label 6px above.
        const [profile, style] = data.fields;
        expect([profile.tag, style.tag]).toEqual(['SELECT', 'INPUT']);
        expect(Math.abs(profile.rect.top - style.rect.top)).toBeLessThanOrEqual(1);
        expect(Math.abs(profile.rect.width - style.rect.width)).toBeLessThanOrEqual(1);
        expect(style.rect.left - profile.rect.right).toBeCloseTo(12, 0);
        expect(profile.rect.height).toBeCloseTo(32, 0);
        expect(style.rect.height).toBeCloseTo(32, 0);
        data.labels.forEach((label, index) => {
          expect(label).toMatchObject({ size: '12px', weight: '500' });
          expect(data.fields[index].rect.top - label.bottom).toBeCloseTo(6, 0);
        });
        expect(data.labels.map((label) => label.text)).toEqual(['Profile', 'Style / Directives']);
        // Requirements: a fixed 96px well in regular type.
        expect(data.reqs.height).toBeCloseTo(96, 0);
        expect(data.reqs.resize).toBe('none');
        expect(data.reqs.family.toLowerCase()).not.toMatch(/mono|consolas|courier/);
        expect(data.reqs.padding).toBe('8px 10px');
        // Plan Generation: alone, at the right of the card content, 32px, blue.
        expect(data.siblings).toBe(1);
        expect(data.run.text).toBe('Plan Generation');
        expect(Math.abs(data.run.rect.right - data.card.contentRight)).toBeLessThanOrEqual(1);
        expect(data.run.rect.height).toBeCloseTo(32, 0);
        expect(rgbStops(data.run.face)).toEqual(['#2c6ceb', '#1b52c9'].map(hexToRgb));
        expect(data.loadingDisplay).toBe('none');
        expect(data.resultsDisplay).toBe('none');
        expect(data.overflow).toBeLessThanOrEqual(1);
      });
    }
  }

  for (const theme of THEMES) {
    test(`Planner running state (${theme}): raised block in order, a lone Cancel, Plan Generation visible but disabled; then fixed monospace output wells`, async ({ page }) => {
      const { releasePlanner } = await openBoardPage(page, { fixture: 'planner-running', width: 560, theme, holdPlanner: true });
      const idleFace = await page.locator('#planner-run-btn').evaluate((node) => getComputedStyle(node).backgroundImage);
      await page.locator('#planner-reqs').fill('A portrait in soft studio light, light blue background, film grain.');
      await page.locator('#planner-run-btn').click();
      await expect(page.locator('#planner-loading')).toBeVisible();
      await expect(page.locator('#planner-run-btn')).toBeVisible();
      await expect(page.locator('#planner-run-btn')).toBeDisabled();
      const running = await page.evaluate(() => {
        const rect = (element) => {
          const box = element.getBoundingClientRect();
          return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
        };
        const style = (element) => getComputedStyle(element);
        const block = document.querySelector('#planner-loading');
        const blockStyle = style(block);
        const ring = block.querySelector('.openclaw-progress-ring');
        const chip = block.querySelector('.openclaw-chip');
        const label = block.querySelector('.openclaw-progress-label');
        const preview = block.querySelector('#planner-stream-preview');
        const cancel = block.querySelector('#planner-cancel-btn');
        const run = document.querySelector('#planner-run-btn');
        const card = block.closest('.openclaw-card');
        const cardStyle = style(card);
        return {
          block: { background: blockStyle.backgroundColor, radius: blockStyle.borderTopLeftRadius, padding: blockStyle.paddingTop, rect: rect(block), contentRight: rect(block).right - parseFloat(blockStyle.paddingRight) },
          order: [rect(ring).top, rect(label).top, rect(preview).top, rect(cancel).top, rect(run).top],
          ring: [ring.offsetWidth, ring.offsetHeight],
          chip: { text: chip.textContent, height: rect(chip).height, right: rect(chip).right },
          stage: block.querySelector('#planner-stage').textContent,
          preview: { height: rect(preview).height, resize: style(preview).resize, family: style(preview).fontFamily },
          cancel: { rect: rect(cancel), face: style(cancel).backgroundImage },
          run: { rect: rect(run), face: style(run).backgroundImage, disabled: run.disabled },
          cardContentRight: rect(card).right - parseFloat(cardStyle.paddingRight),
          gapBlockToRun: rect(run).top - rect(block).bottom,
        };
      });
      expect(running.block.background).toBe(theme === 'dark' ? 'rgb(37, 38, 42)' : running.block.background);
      expect(running.block.radius).toBe('10px');
      expect(running.block.padding).toBe('12px');
      expect(running.order).toEqual([...running.order].sort((left, right) => left - right));
      // The ring element is 17 px inside the board's 20 px box (see the spinner test above).
      expect(running.ring[0]).toBeCloseTo(17, 0);
      expect(running.ring[1]).toBeCloseTo(17, 0);
      expect(running.chip.text).toBe('Running');
      expect(running.chip.height).toBeCloseTo(20, 0);
      expect(Math.abs(running.chip.right - running.block.contentRight)).toBeLessThanOrEqual(1);
      expect(running.preview.height).toBeGreaterThanOrEqual(71);
      expect(running.preview.resize).toBe('none');
      expect(running.preview.family.toLowerCase()).toMatch(/mono|consolas|courier/);
      // Cancel is alone at the right of the block content; Plan Generation stays alone at the right below it, disabled face.
      expect(Math.abs(running.cancel.rect.right - running.block.contentRight)).toBeLessThanOrEqual(1);
      expect(running.cancel.rect.height).toBeCloseTo(32, 0);
      expect(running.run.disabled).toBe(true);
      expect(Math.abs(running.run.rect.right - running.cardContentRight)).toBeLessThanOrEqual(1);
      expect(running.run.face).not.toBe(idleFace);
      expect(running.gapBlockToRun).toBeCloseTo(12, 0);
      releasePlanner();
      await expect(page.locator('#planner-out-pos')).toHaveValue(/soft studio lighting/);
      await expect(page.locator('#planner-run-btn')).toBeEnabled();
      const output = await page.evaluate(() => {
        const rect = (element) => {
          const box = element.getBoundingClientRect();
          return { top: box.top, bottom: box.bottom, height: box.height };
        };
        const style = (element) => getComputedStyle(element);
        const wells = ['planner-out-pos', 'planner-out-neg', 'planner-out-params'].map((id) => {
          const well = document.querySelector(`#${id}`);
          const label = well.closest('.openclaw-input-group').querySelector('label');
          return { id, height: rect(well).height, resize: style(well).resize, family: style(well).fontFamily, size: style(well).fontSize, line: style(well).lineHeight, radius: style(well).borderTopLeftRadius, gapToLabel: rect(well).top - rect(label).bottom };
        });
        const card = document.querySelector('#planner-results .openclaw-card');
        const title = card.querySelector('.openclaw-card-title');
        return { wells, card: { padding: style(card).paddingTop, gap: style(card).rowGap, title: title.textContent } };
      });
      expect(output.card).toEqual({ padding: '16px', gap: '12px', title: 'Plan Output' });
      const [positive, negative, params] = output.wells;
      expect(positive.height).toBeCloseTo(92, 0);
      expect(negative.height).toBeCloseTo(56, 0);
      expect(params.height).toBeCloseTo(92, 0);
      for (const well of output.wells) {
        expect(well.resize, well.id).toBe('none');
        expect(well.family.toLowerCase(), well.id).toMatch(/mono|consolas|courier/);
        expect(well.size, well.id).toBe('12px');
        expect(well.radius, well.id).toBe('7px');
        expect(well.gapToLabel, well.id).toBeCloseTo(6, 0);
      }
    });
  }

  // Variants, board 08, and the card error banner of B08-3. The window is 1280 px wide at every sidebar width.
  for (const width of [373, 560, 800]) {
    for (const theme of THEMES) {
      test(`Variants at ${width}px (${theme}): two form cards, fixed monospace wells, equal Strategy and Count, card error banner`, async ({ page }) => {
        await openBoardPage(page, { fixture: 'variants', width, theme });
        await page.locator('#var-base-params').fill('{"width": 1024, "height": 1024, "seed": 0');
        await page.locator('#var-run-btn').click();
        const data = await page.evaluate(() => {
          const rect = (element) => {
            const box = element.getBoundingClientRect();
            return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
          };
          const style = (element) => getComputedStyle(element);
          const cards = [...document.querySelectorAll('.openclaw-card-form')];
          const card = cards[0];
          const cardStyle = style(card);
          const title = card.querySelector('.openclaw-card-title');
          const box = card.querySelector('.openclaw-error-box');
          const boxStyle = style(box);
          const icon = box.querySelector('svg');
          const text = box.querySelector('.openclaw-error-text');
          const base = document.querySelector('#var-base-params');
          const baseStyle = style(base);
          const strategy = document.querySelector('#var-strategy');
          const count = document.querySelector('#var-seed-count');
          const run = document.querySelector('#var-run-btn');
          const output = document.querySelector('#var-output');
          const outputStyle = style(output);
          return {
            media: window.matchMedia('(max-width: 820px)').matches,
            cardCount: cards.length,
            card: { padding: cardStyle.paddingTop, gap: cardStyle.rowGap, contentRight: rect(card).right - parseFloat(cardStyle.paddingRight) },
            title: { size: style(title).fontSize, weight: style(title).fontWeight, border: style(title).borderBottomWidth, text: title.textContent },
            box: { role: box.getAttribute('role'), display: boxStyle.display, radius: boxStyle.borderTopLeftRadius, padding: boxStyle.padding, background: boxStyle.backgroundColor, shadow: boxStyle.boxShadow, top: rect(box).top, bottom: rect(box).bottom, text: text.textContent, iconSize: [rect(icon).width, rect(icon).height], iconColor: style(icon).color, iconLeft: rect(icon).left - rect(box).left, textLeft: rect(text).left - rect(icon).right },
            titleBottom: rect(title).bottom,
            baseTop: rect(base).top,
            base: { height: rect(base).height, resize: baseStyle.resize, family: baseStyle.fontFamily, size: baseStyle.fontSize, line: baseStyle.lineHeight, radius: baseStyle.borderTopLeftRadius },
            pair: { strategy: rect(strategy), count: rect(count), strategyHeight: rect(strategy).height, countHeight: rect(count).height },
            run: { rect: rect(run), face: style(run).backgroundImage },
            output: { height: rect(output).height, resize: outputStyle.resize, family: outputStyle.fontFamily, readOnly: output.readOnly, label: output.getAttribute('aria-label'), overflowY: outputStyle.overflowY },
          };
        });
        expect(data.media).toBe(false);
        expect(data.cardCount).toBe(2);
        expect(data.card).toMatchObject({ padding: '16px', gap: '12px' });
        expect(Math.abs(data.run.rect.right - data.card.contentRight)).toBeLessThanOrEqual(1);
        expect(data.title).toEqual({ size: '14px', weight: '600', border: '0px', text: 'Variants Configuration' });
        expect(data.box.role).toBe('alert');
        expect(data.box.display).toBe('flex');
        expect(data.box.radius).toBe('10px');
        expect(data.box.padding).toBe('10px 12px');
        // The card error banner is the error tone at 12 percent (board 08); both colour forms are read.
        const tint = parseColor(data.box.background);
        const tone = theme === 'dark' ? [255, 105, 97] : [198, 40, 40];
        expect(tint[3]).toBeCloseTo(0.12, 2);
        for (let channel = 0; channel < 3; channel += 1) expect(Math.abs(tint[channel] - tone[channel])).toBeLessThanOrEqual(1);
        expect(data.box.shadow).toMatch(/inset/);
        expect(data.box.text.startsWith('Base parameters must be valid JSON')).toBe(true);
        expect(data.box.iconSize).toEqual([16, 16]);
        expect(data.box.iconLeft).toBeCloseTo(12, 0);
        expect(data.box.textLeft).toBeCloseTo(10, 0);
        // The banner sits in the card directly under the section title, and the Base Parameters well follows it.
        expect(data.box.top - data.titleBottom).toBeCloseTo(12, 0);
        expect(data.baseTop - data.box.bottom).toBeGreaterThan(11);
        expect(data.base.resize).toBe('none');
        expect(data.base.family.toLowerCase()).toMatch(/mono|consolas|courier/);
        expect(data.base.size).toBe('12px');
        expect(data.base.radius).toBe('7px');
        expect(data.base.height).toBeCloseTo(92, 0);
        // Strategy and Count are two equal columns of one row, both 32 px.
        expect(Math.abs(data.pair.strategy.width - data.pair.count.width)).toBeLessThanOrEqual(1);
        expect(Math.abs(data.pair.strategy.top - data.pair.count.top)).toBeLessThanOrEqual(1);
        expect(data.pair.count.left - data.pair.strategy.right).toBeCloseTo(12, 0);
        expect(data.pair.strategyHeight).toBeCloseTo(32, 0);
        expect(data.pair.countHeight).toBeCloseTo(32, 0);
        expect(data.run.rect.height).toBeCloseTo(32, 0);
        expect(data.run.face).toMatch(/gradient/);
        // The output well is empty, read-only, fixed at 160 px and not resizable.
        expect(data.output).toMatchObject({ readOnly: true, label: 'Output (List of Params)', resize: 'none' });
        expect(data.output.family.toLowerCase()).toMatch(/mono|consolas|courier/);
        expect(data.output.height).toBeCloseTo(160, 0);
        await page.locator('#var-base-params').fill('{"width": 1024, "height": 1024, "seed": 0}');
        await page.locator('#var-run-btn').click();
        await expect(page.locator('#var-output')).toHaveValue(/"seed": 1/);
        await expect(page.locator('.openclaw-error-box')).toBeHidden();
        const filled = await page.evaluate(() => {
          const output = document.querySelector('#var-output');
          const box = output.getBoundingClientRect();
          return { height: box.height, scrolls: output.scrollHeight > output.clientHeight, overflowY: getComputedStyle(output).overflowY };
        });
        expect(filled.height).toBeCloseTo(300, 0);
        expect(filled.scrolls).toBe(true);
        expect(['auto', 'scroll']).toContain(filled.overflowY);
      });
    }
  }

  // The shared banner (board 01) as the Parameter Lab shows it for a host queue it cannot observe (B13-8): the slot is
  // above the page title, red, role alert, a 16 px icon, the message and a 28 px dismiss icon button.
  for (const theme of THEMES) {
    test(`shared banner (${theme}): host queue banner above the title is red, role alert, icon, message and a 28px dismiss button`, async ({ page }) => {
      await openBoardPage(page, { fixture: 'parameter-lab-queue', width: 560, theme });
      await buildParameterLabPlan(page);
      await page.locator('#lab-run-all').click();
      const banner = page.locator('.openclaw-banner');
      await expect(banner).toContainText("This ComfyUI frontend's queue cannot be observed; Parameter Lab runs are disabled.");
      const data = await page.evaluate(() => {
        const rect = (element) => {
          const box = element.getBoundingClientRect();
          return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
        };
        const style = (element) => getComputedStyle(element);
        const banner = document.querySelector('.openclaw-banner');
        const bannerStyle = style(banner);
        const icon = banner.querySelector('svg');
        const message = banner.querySelector('span');
        const close = banner.querySelector('.openclaw-banner-close');
        const closeStyle = style(close);
        const track = document.querySelector('.openclaw-tabs');
        const title = document.querySelector('h2.openclaw-page-title');
        return {
          role: banner.getAttribute('role'),
          radius: bannerStyle.borderTopLeftRadius,
          padding: bannerStyle.padding,
          background: bannerStyle.backgroundColor,
          capsuleBackground: style(document.querySelector('.openclaw-chrome')).backgroundColor,
          shadow: bannerStyle.boxShadow,
          fontSize: bannerStyle.fontSize,
          iconSize: [rect(icon).width, rect(icon).height],
          iconColor: style(icon).color,
          messageColor: style(message).color,
          close: { width: rect(close).width, height: rect(close).height, label: close.getAttribute('aria-label'), radius: closeStyle.borderTopLeftRadius, background: closeStyle.backgroundColor, glyph: close.textContent },
          closeInside: rect(close).right <= rect(banner).right && rect(close).left >= rect(banner).left,
          belowTrack: rect(banner).top - rect(track).bottom,
          aboveTitle: title ? rect(title).top - rect(banner).bottom : null,
          bannerWidth: rect(banner).width,
          parentWidth: rect(banner.parentElement).width,
          messageRight: rect(message).right,
          closeLeft: rect(close).left,
        };
      });
      expect(data.role).toBe('alert');
      expect(data.radius).toBe('10px');
      expect(data.padding).toBe('8px 8px 8px 12px');
      // The banner has an opaque, red-tinted face (it sits over the glass capsule), distinct from the capsule's own face.
      const face = parseColor(data.background);
      expect(face[3]).toBe(1);
      expect(face[0]).toBeGreaterThan(face[1]);
      expect(face[0]).toBeGreaterThan(face[2]);
      expect(data.background).not.toBe(data.capsuleBackground);
      expect(data.shadow).toMatch(/inset/);
      expect(data.fontSize).toBe('12px');
      expect(data.iconSize).toEqual([16, 16]);
      expect(data.iconColor).not.toBe(data.messageColor);
      expect(data.close).toMatchObject({ width: 28, height: 28, label: 'Dismiss', radius: '7px', glyph: '' });
      expect(data.close.background).toBe('rgba(0, 0, 0, 0)');
      expect(data.closeInside).toBe(true);
      expect(data.belowTrack).toBeGreaterThanOrEqual(0);
      expect(data.belowTrack).toBeLessThanOrEqual(10);
      if (data.aboveTitle !== null) expect(data.aboveTitle).toBeGreaterThan(0);
      expect(data.messageRight).toBeLessThanOrEqual(data.closeLeft);
      await page.locator('.openclaw-banner-close').click();
      await expect(banner).toHaveCount(0);
    });
  }

  // Asset Library, board 09. The window is 1280 px wide at every sidebar width.
  for (const width of [373, 560, 800]) {
    for (const theme of THEMES) {
      test(`Library at ${width}px (${theme}): full-width search, segmented category switch with + New, item blocks with equal action rows`, async ({ page }) => {
        await openBoardPage(page, { fixture: 'library', width, theme });
        await expect(page.locator('#lib-list .openclaw-list-item')).toHaveCount(3);
        const data = await page.evaluate(() => {
          const rect = (element) => {
            const box = element.getBoundingClientRect();
            return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
          };
          const style = (element) => getComputedStyle(element);
          const area = document.querySelector('.openclaw-library-page');
          const areaStyle = style(area);
          const contentLeft = rect(area).left + parseFloat(areaStyle.paddingLeft);
          const contentRight = rect(area).right - parseFloat(areaStyle.paddingRight);
          const title = area.querySelector('h2.openclaw-page-title');
          const search = document.querySelector('#lib-search');
          const row = document.querySelector('.openclaw-filter-row');
          const group = document.querySelector('#lib-filter-btns');
          const segments = [...group.querySelectorAll('button')].map((button) => rect(button));
          const selected = group.querySelector('[aria-pressed="true"]');
          const idle = group.querySelector('[aria-pressed="false"]');
          const newBtn = document.querySelector('#lib-new-btn');
          const list = document.querySelector('#lib-list');
          const listStyle = style(list);
          const items = [...list.querySelectorAll('.openclaw-list-item')].map((item) => {
            const itemStyle = style(item);
            const name = item.querySelector('.openclaw-asset-name');
            const tag = item.querySelector('.openclaw-asset-tag');
            const buttons = [...item.querySelectorAll('.openclaw-asset-actions > button')];
            const itemRect = rect(item);
            return {
              background: itemStyle.backgroundColor,
              radius: itemStyle.borderTopLeftRadius,
              padding: itemStyle.paddingTop,
              left: itemRect.left,
              right: itemRect.right,
              contentRight: itemRect.right - parseFloat(itemStyle.paddingRight),
              name: { size: style(name).fontSize, weight: style(name).fontWeight, line: style(name).lineHeight },
              tag: { height: rect(tag).height, radius: style(tag).borderTopLeftRadius, text: tag.textContent, before: getComputedStyle(tag, '::before').content },
              buttons: buttons.map((button) => ({ text: button.textContent, left: rect(button).left, right: rect(button).right, top: rect(button).top, width: rect(button).width, height: rect(button).height, face: style(button).backgroundImage, color: style(button).color })),
            };
          });
          return {
            media: window.matchMedia('(max-width: 820px)').matches,
            titleFirst: area.firstElementChild === title,
            contentLeft,
            contentRight,
            search: { rect: rect(search), radius: style(search).borderTopLeftRadius, shadow: style(search).boxShadow },
            row: { rect: rect(row), groupRect: rect(group), segments, newRect: rect(newBtn), newFace: style(newBtn).backgroundImage, newText: newBtn.textContent },
            selected: { weight: style(selected).fontWeight, face: style(selected).backgroundImage, text: selected.textContent },
            idle: { weight: style(idle).fontWeight, face: style(idle).backgroundImage },
            group: { padding: style(group).paddingTop, radius: style(group).borderTopLeftRadius, gap: style(group).columnGap },
            list: { rect: rect(list), background: listStyle.backgroundColor, padding: listStyle.paddingTop, gap: listStyle.rowGap, radius: listStyle.borderTopLeftRadius },
            items,
          };
        });
        expect(data.media).toBe(false);
        expect(data.titleFirst).toBe(true);
        // Search: the full content width, 32 px, 16 px above the filter row.
        expect(Math.abs(data.search.rect.left - data.contentLeft)).toBeLessThanOrEqual(1);
        expect(Math.abs(data.search.rect.right - data.contentRight)).toBeLessThanOrEqual(1);
        expect(data.search.rect.height).toBeCloseTo(32, 0);
        expect(data.search.radius).toBe('7px');
        expect(data.row.rect.top - data.search.rect.bottom).toBeCloseTo(16, 0);
        // The filter row: a recessed track of four equal keys and + New at the right, all in one row.
        expect(data.group).toEqual({ padding: '3px', radius: '10px', gap: '3px' });
        expect(data.row.segments).toHaveLength(4);
        for (const segment of data.row.segments) {
          expect(segment.height).toBeCloseTo(32, 0);
          expect(Math.abs(segment.width - data.row.segments[0].width)).toBeLessThanOrEqual(1);
          expect(Math.abs(segment.top - data.row.segments[0].top)).toBeLessThanOrEqual(1);
        }
        expect(data.row.newRect.height).toBeCloseTo(32, 0);
        expect(data.row.newRect.left).toBeGreaterThanOrEqual(data.row.groupRect.right);
        expect(Math.abs(data.row.newRect.right - data.contentRight)).toBeLessThanOrEqual(1);
        expect(data.row.newText).toBe('+ New');
        expect(data.row.newFace).not.toBe(data.selected.face);
        expect(data.selected).toMatchObject({ weight: '600', text: 'All' });
        expect(data.idle.weight).toBe('500');
        expect(data.selected.face).not.toBe(data.idle.face);
        expect(data.selected.face).not.toBe(data.row.newFace);
        // The list card holds the three item blocks.
        expect(data.list.padding).toBe('16px');
        expect(data.list.gap).toBe('12px');
        expect(data.list.radius).toBe('12px');
        expect(data.list.rect.top - data.row.rect.bottom).toBeCloseTo(16, 0);
        expect(data.items).toHaveLength(3);
        const counts = [4, 3, 2];
        const labels = [['Edit', 'Del', 'Refine', 'Plan'], ['Edit', 'Del', 'Use'], ['Edit', 'Del']];
        data.items.forEach((item, index) => {
          expect(item.background).not.toBe(data.list.background);
          expect(item.radius).toBe('10px');
          expect(item.padding).toBe('12px');
          expect(item.name).toEqual({ size: '13px', weight: '600', line: '18px' });
          expect(item.tag.height).toBeCloseTo(20, 0);
          expect(item.tag.radius).toBe('10px');
          expect(['none', 'normal']).toContain(item.tag.before);
          expect(item.buttons.map((button) => button.text)).toEqual(labels[index]);
          expect(item.buttons).toHaveLength(counts[index]);
          for (const button of item.buttons) {
            expect(button.height).toBeCloseTo(32, 0);
            expect(Math.abs(button.width - item.buttons[0].width)).toBeLessThanOrEqual(1);
            expect(Math.abs(button.top - item.buttons[0].top)).toBeLessThanOrEqual(1);
          }
          expect(Math.abs(item.buttons[item.buttons.length - 1].right - item.contentRight)).toBeLessThanOrEqual(1);
          // At most one blue primary per item, and it is the last button; Del is the danger button and not the primary.
          const primaries = item.buttons.filter((button) => /gradient/.test(button.face) && button.text !== 'Del' && ['Plan', 'Use'].includes(button.text));
          expect(primaries.length).toBe(index < 2 ? 1 : 0);
          const del = item.buttons[1];
          expect(del.color).not.toBe(item.buttons[0].color);
        });
      });
    }
  }

  // Edit Preset, board 09 frame B: a popover inside the sidebar over a dimmed page, at the narrow widths and at the 600 floor.
  for (const width of [373, 560, 600, 800]) {
    for (const theme of THEMES) {
      test(`Edit Preset dialog at ${width}px (${theme}): scrim covers the sidebar only, dialog floats inside it, Cancel and Save an equal pair`, async ({ page }) => {
        await openBoardPage(page, { fixture: 'library-edit', width, theme });
        await expect(page.locator('#lib-list .openclaw-list-item')).toHaveCount(3);
        await page.locator('#lib-list button[data-action="edit"]').first().click();
        await expect(page.locator('#lib-editor-title')).toHaveText('Edit Preset');
        await expect(page.locator('#lib-edit-name')).toHaveValue('Portrait base');
        const data = await page.evaluate(() => {
          const rect = (element) => {
            const box = element.getBoundingClientRect();
            return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
          };
          const style = (element) => getComputedStyle(element);
          const root = document.querySelector('.openclaw-sidebar-container');
          const scrim = document.querySelector('#lib-editor-overlay');
          const dialog = document.querySelector('#lib-editor');
          const dialogStyle = style(dialog);
          const title = document.querySelector('#lib-editor-title');
          const name = document.querySelector('#lib-edit-name');
          const category = document.querySelector('#lib-edit-cat');
          const content = document.querySelector('#lib-edit-params-json');
          const cancel = document.querySelector('#lib-editor-cancel');
          const save = document.querySelector('#lib-editor-save');
          const groups = [...dialog.querySelectorAll('.openclaw-input-group')];
          const topmost = document.elementFromPoint(rect(dialog).left + 40, rect(dialog).top + 40);
          return {
            media: window.matchMedia('(max-width: 820px)').matches,
            viewportWidth: window.innerWidth,
            root: rect(root),
            scrim: { rect: rect(scrim), display: style(scrim).display, position: style(scrim).position, background: style(scrim).backgroundColor },
            dialog: { rect: rect(dialog), radius: dialogStyle.borderTopLeftRadius, padding: dialogStyle.paddingTop, gap: dialogStyle.rowGap, background: dialogStyle.backgroundColor, shadow: dialogStyle.boxShadow, role: dialog.getAttribute('role'), labelledby: dialog.getAttribute('aria-labelledby'), contentRight: rect(dialog).right - parseFloat(dialogStyle.paddingRight), contentLeft: rect(dialog).left + parseFloat(dialogStyle.paddingLeft) },
            insideDialog: dialog.contains(topmost),
            title: { size: style(title).fontSize, weight: style(title).fontWeight },
            fields: { name: rect(name).height, category: rect(category).height, nameWidth: rect(name).width, groupWidth: rect(groups[0]).width },
            content: { height: rect(content).height, resize: style(content).resize, family: style(content).fontFamily, size: style(content).fontSize },
            cancel: rect(cancel),
            save: { rect: rect(save), face: style(save).backgroundImage },
            cancelFace: style(cancel).backgroundImage,
            pageScrolls: document.documentElement.scrollWidth > document.documentElement.clientWidth,
          };
        });
        expect(data.media).toBe(false);
        // The scrim is the sidebar's box, not the window's.
        expect(data.scrim.position).toBe('absolute');
        expect(data.scrim.display).toBe('flex');
        expect(Math.abs(data.scrim.rect.left - data.root.left)).toBeLessThanOrEqual(1);
        expect(Math.abs(data.scrim.rect.right - data.root.right)).toBeLessThanOrEqual(1);
        expect(Math.abs(data.scrim.rect.top - data.root.top)).toBeLessThanOrEqual(1);
        expect(data.scrim.rect.width).toBeLessThan(data.viewportWidth);
        expect(data.scrim.background).toMatch(/^rgba\(0, 0, 0, 0\.[0-9]+\)$/);
        // The dialog floats 96 px below the sidebar's top and stays inside it, 32 px from each side (496 px at most).
        expect(data.dialog).toMatchObject({ radius: '16px', padding: '20px', gap: '16px', role: 'dialog', labelledby: 'lib-editor-title' });
        expect(data.dialog.rect.top - data.root.top).toBeCloseTo(96, 0);
        expect(data.dialog.rect.left).toBeGreaterThanOrEqual(data.root.left + 31);
        expect(data.dialog.rect.right).toBeLessThanOrEqual(data.root.right - 31);
        expect(data.dialog.rect.width).toBeLessThanOrEqual(497);
        if (width <= 560) expect(data.dialog.rect.width).toBeCloseTo(width - 64, 0);
        expect(data.dialog.shadow).not.toBe('none');
        expect(data.insideDialog).toBe(true);
        expect(data.title).toEqual({ size: '14px', weight: '600' });
        expect(data.fields.name).toBeCloseTo(32, 0);
        expect(data.fields.category).toBeCloseTo(32, 0);
        expect(Math.abs(data.fields.nameWidth - data.fields.groupWidth)).toBeLessThanOrEqual(1);
        expect(data.content.height).toBeCloseTo(128, 0);
        expect(data.content.resize).toBe('none');
        expect(data.content.family.toLowerCase()).toMatch(/mono|consolas|courier/);
        // Cancel and Save are equal, on one row, with Save primary at the right and both inside the dialog's content box.
        expect(Math.abs(data.cancel.width - data.save.rect.width)).toBeLessThanOrEqual(1);
        expect(Math.abs(data.cancel.top - data.save.rect.top)).toBeLessThanOrEqual(1);
        expect(data.cancel.height).toBeCloseTo(32, 0);
        expect(data.save.rect.left).toBeGreaterThanOrEqual(data.cancel.right);
        expect(data.cancel.left).toBeGreaterThanOrEqual(data.dialog.contentLeft - 1);
        expect(data.save.rect.right).toBeLessThanOrEqual(data.dialog.contentRight + 1);
        expect(data.save.face).not.toBe(data.cancelFace);
        expect(data.pageScrolls).toBe(false);
        // A click on the backdrop closes it; the dialog itself does not.
        await page.locator('#lib-editor-title').click();
        await expect(page.locator('#lib-editor-overlay')).toBeVisible();
        await page.mouse.click(Math.round(data.scrim.rect.left + 8), Math.round(data.scrim.rect.top + 8));
        await expect(page.locator('#lib-editor-overlay')).toBeHidden();
      });
    }
  }

  // Explorer, board 10. The window is 1280 px wide at every sidebar width; the locale and time zone match the fixture.
  test.describe('Explorer', () => {
    test.use({ locale: 'en-US', timezoneId: 'UTC' });
    for (const width of [373, 560, 800]) {
      for (const theme of THEMES) {
        test(`Explorer at ${width}px (${theme}): stacked cards, two-key switch, fixed inventory well, workflow well and an equal action pair`, async ({ page }) => {
          await openBoardPage(page, { fixture: 'explorer', width, theme });
          await expect(page.getByRole('heading', { name: 'Nodes (1284)' })).toBeVisible();
          const data = await page.evaluate(() => {
            const rect = (element) => {
              const box = element.getBoundingClientRect();
              return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
            };
            const style = (element) => getComputedStyle(element);
            const area = document.querySelector('.openclaw-explorer-page');
            const areaStyle = style(area);
            const contentLeft = rect(area).left + parseFloat(areaStyle.paddingLeft);
            const contentRight = rect(area).right - parseFloat(areaStyle.paddingRight);
            const title = area.querySelector('h2.openclaw-page-title');
            const [inventory, preflight] = area.querySelectorAll(':scope > .openclaw-card');
            const inventoryStyle = style(inventory);
            const group = inventory.querySelector('.openclaw-segmented');
            const keys = [...group.querySelectorAll('button')];
            const search = inventory.querySelector('#explorer-search');
            const status = inventory.querySelector('.openclaw-inventory-status');
            const list = inventory.querySelector('.openclaw-inventory-list');
            const listStyle = style(list);
            const groupHead = list.querySelector('.openclaw-inv-group');
            const row = list.querySelector('.openclaw-inv-item');
            const more = list.querySelector('.openclaw-inv-more');
            const cardTitle = preflight.querySelector('.openclaw-card-title');
            const note = preflight.querySelector('.openclaw-card-note');
            const well = preflight.querySelector('#explorer-workflow');
            const wellStyle = style(well);
            const clear = preflight.querySelector('#explorer-clear-btn');
            const run = preflight.querySelector('#explorer-run-btn');
            const results = preflight.querySelector('.openclaw-preflight-results');
            return {
              media: window.matchMedia('(max-width: 820px)').matches,
              titleFirst: area.firstElementChild === title,
              contentLeft,
              contentRight,
              inventory: { rect: rect(inventory), padding: inventoryStyle.paddingTop, gap: inventoryStyle.rowGap, radius: inventoryStyle.borderTopLeftRadius, contentRight: rect(inventory).right - parseFloat(inventoryStyle.paddingRight), contentLeft: rect(inventory).left + parseFloat(inventoryStyle.paddingLeft) },
              preflight: rect(preflight),
              group: { rect: rect(group), keys: keys.map((key) => rect(key)), labels: keys.map((key) => key.textContent), pressed: keys.map((key) => key.getAttribute('aria-pressed')), selectedFace: style(keys[0]).backgroundImage, idleFace: style(keys[1]).backgroundImage },
              search: { rect: rect(search), radius: style(search).borderTopLeftRadius },
              status: { size: style(status).fontSize, line: style(status).lineHeight, text: status.textContent },
              list: { rect: rect(list), radius: listStyle.borderTopLeftRadius, overflowY: listStyle.overflowY, scrolls: list.scrollHeight > list.clientHeight, background: listStyle.backgroundColor },
              groupHead: { size: style(groupHead).fontSize, weight: style(groupHead).fontWeight, line: style(groupHead).lineHeight },
              row: { size: style(row).fontSize, line: style(row).lineHeight, overflow: style(row).textOverflow },
              more: more ? { size: style(more).fontSize, fontStyle: style(more).fontStyle } : null,
              cardTitle: { size: style(cardTitle).fontSize, weight: style(cardTitle).fontWeight },
              note: { size: style(note).fontSize, line: style(note).lineHeight },
              well: { rect: rect(well), resize: wellStyle.resize, family: wellStyle.fontFamily, size: wellStyle.fontSize, radius: wellStyle.borderTopLeftRadius },
              pair: { clear: rect(clear), run: rect(run), runFace: style(run).backgroundImage, clearFace: style(clear).backgroundImage },
              resultsHidden: results.hidden || style(results).display === 'none',
              contentOfPreflightRight: rect(preflight).right - parseFloat(style(preflight).paddingRight),
            };
          });
          expect(data.media).toBe(false);
          expect(data.titleFirst).toBe(true);
          // The two cards are stacked in the page column, each the full content width, 16 px apart.
          expect(Math.abs(data.inventory.rect.left - data.contentLeft)).toBeLessThanOrEqual(1);
          expect(Math.abs(data.inventory.rect.right - data.contentRight)).toBeLessThanOrEqual(1);
          expect(Math.abs(data.preflight.left - data.contentLeft)).toBeLessThanOrEqual(1);
          expect(Math.abs(data.preflight.right - data.contentRight)).toBeLessThanOrEqual(1);
          expect(data.preflight.top - data.inventory.rect.bottom).toBeCloseTo(16, 0);
          expect(data.inventory).toMatchObject({ padding: '16px', gap: '12px', radius: '12px' });
          // The view switch is a recessed track of two equal keys; the search field and the list well are full width.
          expect(data.group.labels).toEqual(['Inventory', 'Snapshots']);
          expect(data.group.pressed).toEqual(['true', 'false']);
          expect(data.group.keys[1].left).toBeGreaterThan(data.group.keys[0].right);
          expect(Math.abs(data.group.keys[0].width - data.group.keys[1].width)).toBeLessThanOrEqual(1);
          expect(Math.abs(data.group.keys[0].top - data.group.keys[1].top)).toBeLessThanOrEqual(1);
          expect(data.group.keys[0].height).toBeCloseTo(32, 0);
          expect(Math.abs(data.group.rect.width - (data.inventory.contentRight - data.inventory.contentLeft))).toBeLessThanOrEqual(1);
          expect(data.group.selectedFace).not.toBe(data.group.idleFace);
          expect(data.search.rect.height).toBeCloseTo(32, 0);
          expect(data.search.radius).toBe('7px');
          expect(Math.abs(data.search.rect.width - (data.inventory.contentRight - data.inventory.contentLeft))).toBeLessThanOrEqual(1);
          expect(data.status).toMatchObject({ size: '11px', line: '14px' });
          expect(data.status.text).toMatch(/^Snapshot: /);
          // The inventory list is a 232 px well that scrolls inside itself.
          expect(data.list.rect.height).toBeCloseTo(232, 0);
          expect(data.list.radius).toBe('9px');
          expect(['auto', 'scroll']).toContain(data.list.overflowY);
          expect(data.list.scrolls).toBe(true);
          expect(data.groupHead).toEqual({ size: '12px', weight: '600', line: '16px' });
          expect(data.row).toEqual({ size: '12px', line: '20px', overflow: 'ellipsis' });
          // Preflight: card title, description, the 120 px monospace well, then an equal pair with the primary at the right.
          expect(data.cardTitle).toEqual({ size: '14px', weight: '600' });
          expect(data.note).toEqual({ size: '12px', line: '16px' });
          expect(data.well.rect.height).toBeCloseTo(120, 0);
          expect(data.well.resize).toBe('none');
          expect(data.well.family.toLowerCase()).toMatch(/mono|consolas|courier/);
          expect(data.well.size).toBe('12px');
          expect(data.well.radius).toBe('7px');
          expect(Math.abs(data.pair.clear.width - data.pair.run.width)).toBeLessThanOrEqual(1);
          expect(Math.abs(data.pair.clear.top - data.pair.run.top)).toBeLessThanOrEqual(1);
          expect(data.pair.run.left).toBeGreaterThanOrEqual(data.pair.clear.right);
          expect(data.pair.clear.height).toBeCloseTo(32, 0);
          expect(Math.abs(data.pair.run.right - data.contentOfPreflightRight)).toBeLessThanOrEqual(1);
          expect(data.pair.runFace).not.toBe(data.pair.clearFace);
          expect(data.resultsHidden).toBe(true);
        });

        test(`Explorer preflight result at ${width}px (${theme}): result block on the next surface level, colour dot verdict, sections and hint`, async ({ page }) => {
          await openBoardPage(page, { fixture: 'explorer-preflight', width, theme });
          await page.locator('#explorer-workflow').fill(SAMPLE_PREFLIGHT_INPUT);
          await page.locator('#explorer-run-btn').click();
          await expect(page.locator('.openclaw-preflight-results')).toContainText('Issues Detected');
          await expect(page.getByRole('heading', { name: 'Missing Nodes (2)' })).toBeVisible();
          const data = await page.evaluate(() => {
            const rect = (element) => {
              const box = element.getBoundingClientRect();
              return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
            };
            const style = (element) => getComputedStyle(element);
            const preflight = document.querySelectorAll('.openclaw-explorer-page > .openclaw-card')[1];
            const preflightStyle = style(preflight);
            const results = preflight.querySelector('.openclaw-preflight-results');
            const resultsStyle = style(results);
            const well = preflight.querySelector('#explorer-workflow');
            const row = results.querySelector('.openclaw-preflight-verdict-row');
            const verdict = results.querySelector('.openclaw-preflight-verdict');
            const dot = results.querySelector('.openclaw-preflight-dot');
            const save = results.querySelector('.openclaw-preflight-verdict-row button');
            const heading = results.querySelector('.openclaw-preflight-heading');
            const item = results.querySelector('.openclaw-preflight-list li');
            const hint = results.querySelector('.openclaw-preflight-hint');
            const note = results.querySelector('.openclaw-preflight-note');
            const sections = [...results.querySelectorAll('.openclaw-preflight-section')];
            return {
              results: { background: resultsStyle.backgroundColor, card: preflightStyle.backgroundColor, radius: resultsStyle.borderTopLeftRadius, padding: resultsStyle.paddingTop, gap: resultsStyle.rowGap, rect: rect(results), contentRight: rect(results).right - parseFloat(resultsStyle.paddingRight), shadow: resultsStyle.boxShadow },
              well: rect(well).height,
              verdict: { text: verdict.textContent, size: style(verdict).fontSize, weight: style(verdict).fontWeight, line: style(verdict).lineHeight, color: style(verdict).color, family: style(verdict).fontFamily },
              inkOnTint: (() => {
                const probe = document.createElement('span');
                probe.style.color = 'var(--openclaw-tone-error-on-tint)';
                results.appendChild(probe);
                const ink = getComputedStyle(probe).color;
                probe.remove();
                return ink;
              })(),
              dot: { width: rect(dot).width, height: rect(dot).height, radius: style(dot).borderTopLeftRadius, background: style(dot).backgroundColor, left: rect(dot).left - rect(verdict).left },
              save: { rect: rect(save), text: save.textContent },
              rowCenter: [rect(verdict).top + rect(verdict).height / 2, rect(save).top + rect(save).height / 2],
              heading: { size: style(heading).fontSize, weight: style(heading).fontWeight },
              item: { size: style(item).fontSize, line: style(item).lineHeight },
              hint: { family: style(hint).fontFamily, size: style(hint).fontSize, text: hint.textContent },
              note: { size: style(note).fontSize },
              sectionGaps: sections.map((section) => style(section).rowGap),
              sectionHeadings: sections.map((section) => section.querySelector('h4').textContent),
              emoji: /[\u2705\u274C]/.test(results.textContent),
              rowTopInsideBlock: rect(row).top - rect(results).top,
            };
          });
          expect(data.results.background).not.toBe(data.results.card);
          expect(data.results).toMatchObject({ radius: '10px', padding: '12px', gap: '12px', shadow: 'none' });
          expect(data.well).toBeCloseTo(72, 0);
          expect(data.verdict).toMatchObject({ text: 'Issues Detected', size: '13px', weight: '600', line: '18px' });
          expect(data.dot).toMatchObject({ width: 8, height: 8, radius: '4px' });
          // Board 10: the dot is the error tone and the verdict text is the lighter error ink, two different colours. The dark
          // values are the board's; the light text ink is read from the product's own token, not written down here.
          expect(data.dot.background).toBe(theme === 'dark' ? 'rgb(255, 105, 97)' : 'rgb(198, 40, 40)');
          expect(data.verdict.color).toBe(data.inkOnTint);
          if (theme === 'dark') expect(data.verdict.color).toBe('rgb(255, 138, 132)');
          expect(data.dot.left).toBeCloseTo(0, 0);
          expect(data.save.text).toBe('Save Snapshot');
          expect(data.save.rect.height).toBeCloseTo(32, 0);
          expect(Math.abs(data.save.rect.right - data.results.contentRight)).toBeLessThanOrEqual(1);
          expect(Math.abs(data.rowCenter[0] - data.rowCenter[1])).toBeLessThanOrEqual(1);
          expect(data.heading).toEqual({ size: '12px', weight: '600' });
          expect(data.item).toEqual({ size: '12px', line: '18px' });
          expect(data.hint.text).toBe('Try: CLIPTextEncodeSDXL');
          expect(data.hint.family.toLowerCase()).toMatch(/mono|consolas|courier/);
          expect(data.hint.size).toBe('11px');
          expect(data.note.size).toBe('11px');
          expect(data.sectionHeadings).toEqual(['Missing Nodes (2)', 'Missing Models (1)', 'Inactive Branch Findings Suppressed (1)']);
          for (const gap of data.sectionGaps) expect(gap).toBe('6px');
          expect(data.emoji).toBe(false);
          expect(data.rowTopInsideBlock).toBeCloseTo(12, 0);
        });
      }
    }
  });

  // Asset Packs, board 11. The window is 1280 px wide at every sidebar width.
  test.describe('Packs', () => {
    for (const width of [373, 560, 800]) {
      for (const theme of THEMES) {
        test(`Packs at ${width}px (${theme}): equal toolbar pair, one list card of item blocks and equal Export / Uninstall pairs`, async ({ page }) => {
          await openBoardPage(page, { fixture: 'packs', width, theme });
          await expect(page.locator('#pack-list .openclaw-pack-item')).toHaveCount(3);
          const data = await page.evaluate(() => {
            const rect = (element) => {
              const box = element.getBoundingClientRect();
              return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
            };
            const style = (element) => getComputedStyle(element);
            const area = document.querySelector('.openclaw-packs-page');
            const areaStyle = style(area);
            const contentLeft = rect(area).left + parseFloat(areaStyle.paddingLeft);
            const contentRight = rect(area).right - parseFloat(areaStyle.paddingRight);
            const title = area.querySelector('h2.openclaw-page-title');
            const refresh = area.querySelector('#pack-refresh-btn');
            const importButton = area.querySelector('#pack-import-btn');
            const list = area.querySelector('#pack-list');
            const listStyle = style(list);
            const items = [...list.querySelectorAll('.openclaw-pack-item')];
            const item = items[0];
            const itemStyle = style(item);
            const buttons = [...item.querySelectorAll('.openclaw-pack-actions > button')];
            const itemData = (node) => ({
              name: { size: style(node.querySelector('.openclaw-pack-name')).fontSize, weight: style(node.querySelector('.openclaw-pack-name')).fontWeight },
              version: { size: style(node.querySelector('.openclaw-pack-version')).fontSize, weight: style(node.querySelector('.openclaw-pack-version')).fontWeight },
              desc: { size: style(node.querySelector('.openclaw-pack-desc')).fontSize, line: style(node.querySelector('.openclaw-pack-desc')).lineHeight },
              meta: { size: style(node.querySelector('.openclaw-pack-meta')).fontSize, line: style(node.querySelector('.openclaw-pack-meta')).lineHeight },
            });
            return {
              media: window.matchMedia('(max-width: 820px)').matches,
              titleFirst: area.firstElementChild === title,
              contentLeft,
              contentRight,
              refresh: rect(refresh),
              importButton: rect(importButton),
              refreshFace: style(refresh).backgroundImage,
              importFace: style(importButton).backgroundImage,
              list: { rect: rect(list), padding: listStyle.paddingTop, gap: listStyle.rowGap, radius: listStyle.borderTopLeftRadius, background: listStyle.backgroundColor },
              item: { padding: itemStyle.paddingTop, radius: itemStyle.borderTopLeftRadius, background: itemStyle.backgroundColor, rect: rect(item) },
              first: itemData(item),
              count: items.length,
              tops: items.map((node) => rect(node).top),
              buttons: buttons.map((button) => ({ label: button.textContent, rect: rect(button), face: style(button).backgroundImage })),
              buttonsBottom: Math.max(...buttons.map((button) => rect(button).bottom)),
              itemPaddingBottom: parseFloat(itemStyle.paddingBottom),
            };
          });
          expect(data.media).toBe(false);
          expect(data.titleFirst).toBe(true);
          // Refresh and Import Pack are equal halves of the content width with the primary at the right.
          expect(Math.abs(data.refresh.width - data.importButton.width)).toBeLessThanOrEqual(1);
          expect(Math.abs(data.refresh.top - data.importButton.top)).toBeLessThanOrEqual(1);
          expect(data.importButton.left - data.refresh.right).toBeCloseTo(8, 0);
          expect(Math.abs(data.refresh.left - data.contentLeft)).toBeLessThanOrEqual(1);
          expect(Math.abs(data.importButton.right - data.contentRight)).toBeLessThanOrEqual(1);
          expect(data.importFace).not.toBe(data.refreshFace);
          // One list card holds the items as surface-2 blocks.
          expect(Math.abs(data.list.rect.left - data.contentLeft)).toBeLessThanOrEqual(1);
          expect(Math.abs(data.list.rect.right - data.contentRight)).toBeLessThanOrEqual(1);
          expect(data.list).toMatchObject({ padding: '16px', gap: '12px', radius: '12px' });
          expect(data.item).toMatchObject({ padding: '12px', radius: '10px' });
          expect(data.item.background).not.toBe(data.list.background);
          expect(data.first.name).toEqual({ size: '13px', weight: '600' });
          expect(data.first.version).toEqual({ size: '11px', weight: '400' });
          expect(data.first.desc).toEqual({ size: '12px', line: '16px' });
          expect(data.first.meta).toEqual({ size: '11px', line: '14px' });
          expect(data.count).toBe(3);
          expect(data.tops[1] - data.tops[0]).toBeGreaterThan(0);
          // Export and Uninstall are an equal pair at the bottom of the block, no primary.
          expect(data.buttons.map((button) => button.label)).toEqual(['Export', 'Uninstall']);
          expect(Math.abs(data.buttons[0].rect.width - data.buttons[1].rect.width)).toBeLessThanOrEqual(1);
          expect(Math.abs(data.buttons[0].rect.top - data.buttons[1].rect.top)).toBeLessThanOrEqual(1);
          expect(data.buttons[1].rect.left - data.buttons[0].rect.right).toBeCloseTo(8, 0);
          expect(data.buttons[0].rect.height).toBeCloseTo(32, 0);
          expect(data.item.rect.bottom - data.buttonsBottom).toBeCloseTo(data.itemPaddingBottom, 0);
        });

        test(`Packs empty state at ${width}px (${theme}): one centred 180 px recessed well with a ring, a 28 px icon and the text 10 px below it`, async ({ page }) => {
          await openBoardPage(page, { fixture: 'packs-importing', width, theme });
          await expect(page.getByText('No packs installed.')).toBeVisible();
          const data = await page.evaluate(() => {
            const rect = (element) => {
              const box = element.getBoundingClientRect();
              return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
            };
            const style = (element) => getComputedStyle(element);
            const list = document.querySelector('#pack-list');
            const listStyle = style(list);
            const state = list.querySelector('.openclaw-pack-state');
            const stateStyle = style(state);
            const icon = state.querySelector('svg');
            const label = state.querySelector('span');
            return {
              list: { rect: rect(list), padding: listStyle.paddingTop, background: listStyle.backgroundColor },
              state: { rect: rect(state), radius: stateStyle.borderTopLeftRadius, background: stateStyle.backgroundColor, size: stateStyle.fontSize, line: stateStyle.lineHeight, ring: stateStyle.boxShadow, gap: stateStyle.rowGap },
              icon: rect(icon),
              label: rect(label),
              stateCount: list.children.length,
            };
          });
          expect(data.stateCount).toBe(1);
          expect(data.list.padding).toBe('16px');
          expect(data.state.radius).toBe('10px');
          expect(data.state.size).toBe('12px');
          expect(data.state.line).toBe('16px');
          expect(data.state.rect.height).toBeCloseTo(180, 0);
          expect(data.state.gap).toBe('10px');
          expect(data.state.ring).toContain('inset');
          // Dark: the well is a darker recess than the card. Light (board): both are white and the well is told apart by its
          // inset ring.
          if (theme === 'dark') {
            expect(data.state.background).not.toBe(data.list.background);
          } else {
            expect(data.state.background).toBe('rgb(255, 255, 255)');
            expect(data.state.ring).not.toBe('none');
          }
          expect(Math.abs(data.state.rect.left - (data.list.rect.left + 16))).toBeLessThanOrEqual(1);
          expect(Math.abs(data.state.rect.right - (data.list.rect.right - 16))).toBeLessThanOrEqual(1);
          expect(data.icon.width).toBeCloseTo(28, 0);
          expect(data.icon.height).toBeCloseTo(28, 0);
          const stateMid = (data.state.rect.left + data.state.rect.right) / 2;
          expect(Math.abs((data.icon.left + data.icon.right) / 2 - stateMid)).toBeLessThanOrEqual(1);
          expect(Math.abs((data.label.left + data.label.right) / 2 - stateMid)).toBeLessThanOrEqual(1);
          expect(data.label.top - data.icon.bottom).toBeGreaterThanOrEqual(10 - 1);
        });
      }
    }
  });

  // Model Manager, board 12. The window is 1280 px wide at every sidebar width.
  test.describe('Model Manager', () => {
    for (const width of [373, 560, 800]) {
      for (const theme of THEMES) {
        test(`Model Manager at ${width}px (${theme}): filter card, three equal fields, paired actions and the search result blocks`, async ({ page }) => {
          await openBoardPage(page, { fixture: 'model-manager', width, theme });
          await expect(page.locator('#mm-search-results .openclaw-mm-item')).toHaveCount(3);
          const data = await page.evaluate(() => {
            const rect = (element) => {
              const box = element.getBoundingClientRect();
              return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
            };
            const style = (element) => getComputedStyle(element);
            const area = document.querySelector('.openclaw-mm-page');
            const areaStyle = style(area);
            const contentLeft = rect(area).left + parseFloat(areaStyle.paddingLeft);
            const contentRight = rect(area).right - parseFloat(areaStyle.paddingRight);
            const title = area.querySelector('h2.openclaw-page-title');
            const cards = [...area.querySelectorAll(':scope > .openclaw-card')];
            const filter = cards[0];
            const filterStyle = style(filter);
            const query = filter.querySelector('#mm-query');
            const triple = [...filter.querySelectorAll('.openclaw-mm-triple > *')];
            const subdir = filter.querySelector('#mm-destination-subdir');
            const pair = [...filter.querySelectorAll('.openclaw-grid-2 > input')];
            const hint = filter.querySelector('.openclaw-mm-hint');
            const hintStyle = style(hint);
            const buttons = [...filter.querySelectorAll('.openclaw-actions-pair > button')];
            const sectionTitles = cards.slice(1).map((card) => ({ text: card.querySelector('h3').textContent, size: style(card.querySelector('h3')).fontSize, line: style(card.querySelector('h3')).lineHeight, weight: style(card.querySelector('h3')).fontWeight, padding: style(card).paddingTop, radius: style(card).borderTopLeftRadius }));
            const items = [...document.querySelectorAll('#mm-search-results .openclaw-mm-item')];
            const itemStyle = style(items[0]);
            const first = items[0];
            const name = first.querySelector('.openclaw-mm-name');
            const lines = [...first.querySelectorAll('.openclaw-mm-line')];
            const chip = first.querySelector('.openclaw-chip');
            const body = first.querySelector('.openclaw-mm-body');
            const queue = first.querySelector('.openclaw-actions-end > button');
            const third = items[2];
            const warn = third.querySelector('.openclaw-mm-warn');
            return {
              media: window.matchMedia('(max-width: 820px)').matches,
              titleFirst: area.firstElementChild === title,
              contentLeft,
              contentRight,
              cardRects: cards.map((card) => rect(card)),
              filter: { padding: filterStyle.paddingTop, gap: filterStyle.rowGap, radius: filterStyle.borderTopLeftRadius, contentLeft: rect(filter).left + parseFloat(filterStyle.paddingLeft), contentRight: rect(filter).right - parseFloat(filterStyle.paddingRight) },
              query: rect(query),
              triple: triple.map((node) => ({ tag: node.tagName, rect: rect(node) })),
              subdir: rect(subdir),
              pair: pair.map((node) => rect(node)),
              hint: { size: hintStyle.fontSize, line: hintStyle.lineHeight, padding: hintStyle.paddingTop, rect: rect(hint) },
              buttons: buttons.map((button) => ({ label: button.textContent, rect: rect(button), face: style(button).backgroundImage })),
              sectionTitles,
              item: { padding: itemStyle.paddingTop, radius: itemStyle.borderTopLeftRadius, gap: itemStyle.rowGap, rect: rect(first), contentRight: rect(first).right - parseFloat(itemStyle.paddingRight), contentTop: rect(first).top + parseFloat(itemStyle.paddingTop) },
              itemTops: items.map((node) => rect(node)),
              name: { size: style(name).fontSize, line: style(name).lineHeight, weight: style(name).fontWeight },
              lines: lines.map((line) => ({ size: style(line).fontSize, lineHeight: style(line).lineHeight, family: style(line).fontFamily, color: style(line).color, overflowWrap: style(line).overflowWrap, fits: line.scrollWidth <= line.clientWidth + 1 || style(line).display !== 'block' })),
              bodyRect: rect(body),
              chip: rect(chip),
              queue: rect(queue),
              warn: { size: style(warn).fontSize, line: style(warn).lineHeight },
              bodyOverflow: body.scrollWidth <= body.clientWidth + 1,
            };
          });
          expect(data.media).toBe(false);
          expect(data.titleFirst).toBe(true);
          expect(data.cardRects).toHaveLength(4);
          for (const card of data.cardRects) {
            expect(Math.abs(card.left - data.contentLeft)).toBeLessThanOrEqual(1);
            expect(Math.abs(card.right - data.contentRight)).toBeLessThanOrEqual(1);
          }
          for (let index = 1; index < data.cardRects.length; index += 1) {
            expect(data.cardRects[index].top - data.cardRects[index - 1].bottom).toBeCloseTo(16, 0);
          }
          // Filter card: padding 16, gap 8, radius 12; search and destination fields full row.
          expect(data.filter).toMatchObject({ padding: '16px', gap: '8px', radius: '12px' });
          expect(Math.abs(data.query.width - (data.filter.contentRight - data.filter.contentLeft))).toBeLessThanOrEqual(1);
          expect(data.query.height).toBeCloseTo(32, 0);
          expect(Math.abs(data.subdir.width - (data.filter.contentRight - data.filter.contentLeft))).toBeLessThanOrEqual(1);
          // Source, type and install state: three equal columns 8 px apart; the last two are native selects.
          expect(data.triple.map((node) => node.tag)).toEqual(['INPUT', 'SELECT', 'SELECT']);
          expect(Math.abs(data.triple[0].rect.width - data.triple[1].rect.width)).toBeLessThanOrEqual(1);
          expect(Math.abs(data.triple[1].rect.width - data.triple[2].rect.width)).toBeLessThanOrEqual(1);
          expect(data.triple[1].rect.left - data.triple[0].rect.right).toBeCloseTo(8, 0);
          expect(data.triple[2].rect.left - data.triple[1].rect.right).toBeCloseTo(8, 0);
          expect(Math.abs(data.triple[0].rect.top - data.triple[2].rect.top)).toBeLessThanOrEqual(1);
          // Filename and tags are an equal pair.
          expect(Math.abs(data.pair[0].width - data.pair[1].width)).toBeLessThanOrEqual(1);
          expect(data.pair[1].left - data.pair[0].right).toBeCloseTo(8, 0);
          // The 11 px hint sits above the Refresh All / Search pair, the primary at the right.
          expect(data.hint).toMatchObject({ size: '11px', line: '14px', padding: '4px' });
          expect(data.hint.rect.bottom).toBeLessThanOrEqual(data.buttons[0].rect.top + 1);
          expect(data.buttons.map((button) => button.label)).toEqual(['Refresh All', 'Search']);
          expect(Math.abs(data.buttons[0].rect.width - data.buttons[1].rect.width)).toBeLessThanOrEqual(1);
          expect(data.buttons[1].rect.left - data.buttons[0].rect.right).toBeCloseTo(8, 0);
          expect(data.buttons[0].rect.height).toBeCloseTo(32, 0);
          expect(data.buttons[1].face).not.toBe(data.buttons[0].face);
          // Section titles 14/20/600 in cards of padding 16 and radius 12.
          expect(data.sectionTitles).toEqual([
            { text: 'Search Results', size: '14px', line: '20px', weight: '600', padding: '16px', radius: '12px' },
            { text: 'Download Tasks', size: '14px', line: '20px', weight: '600', padding: '16px', radius: '12px' },
            { text: 'Installations', size: '14px', line: '20px', weight: '600', padding: '16px', radius: '12px' },
          ]);
          // Result blocks: padding 12, radius 10, 12 px apart (the card gap); name 13/18/600; lines 11/14 monospace.
          expect(data.item).toMatchObject({ padding: '12px', radius: '10px', gap: '10px' });
          expect(data.itemTops[1].top - data.itemTops[0].bottom).toBeCloseTo(12, 0);
          expect(data.name).toEqual({ size: '13px', line: '18px', weight: '600' });
          for (const line of data.lines) {
            expect(line.size).toBe('11px');
            expect(line.lineHeight).toBe('14px');
            expect(line.family.toLowerCase()).toMatch(/mono|consolas|courier/);
            expect(line.overflowWrap).toBe('anywhere');
          }
          expect(data.lines[1].color).not.toBe(data.lines[0].color);
          expect(data.bodyOverflow).toBe(true);
          // The chip sits at the top right of the block; Queue Download is alone at the right.
          expect(Math.abs(data.chip.right - data.item.contentRight)).toBeLessThanOrEqual(1);
          expect(Math.abs(data.chip.top - data.item.contentTop)).toBeLessThanOrEqual(2);
          expect(data.chip.height).toBeCloseTo(20, 0);
          expect(Math.abs(data.queue.right - data.item.contentRight)).toBeLessThanOrEqual(1);
          expect(data.queue.height).toBeCloseTo(32, 0);
          expect(data.warn).toEqual({ size: '11px', line: '14px' });
        });

        test(`Model Manager tasks at ${width}px (${theme}): text state lines, a lone action at the right and the installation blocks`, async ({ page }) => {
          await openBoardPage(page, { fixture: 'model-manager-tasks', width, theme });
          await expect(page.locator('#mm-tasks .openclaw-mm-item')).toHaveCount(3);
          // IMPORTANT: the tab loads search, tasks and installations one after another. The read below takes
          // all lists in one pass and does not retry, so wait for the last list as well; waiting only for
          // the tasks reads an empty installations list at random on a slow runner.
          await expect(page.locator('#mm-installations .openclaw-mm-item')).toHaveCount(2);
          const data = await page.evaluate(() => {
            const rect = (element) => {
              const box = element.getBoundingClientRect();
              return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
            };
            const style = (element) => getComputedStyle(element);
            const tasks = [...document.querySelectorAll('#mm-tasks .openclaw-mm-item')];
            const installations = [...document.querySelectorAll('#mm-installations .openclaw-mm-item')];
            const contentRight = (node) => rect(node).right - parseFloat(style(node).paddingRight);
            return {
              tasks: tasks.map((node) => ({
                lines: [...node.querySelectorAll('.openclaw-mm-line')].map((line) => ({ text: line.textContent, size: style(line).fontSize, color: style(line).color })),
                button: node.querySelector('button') ? { label: node.querySelector('button').textContent, rect: rect(node.querySelector('button')), contentRight: contentRight(node), face: style(node.querySelector('button')).backgroundImage } : null,
                hasBar: Boolean(node.querySelector('progress, .openclaw-progress, [role="progressbar"]')),
                bodyBottomToItem: rect(node).bottom - parseFloat(style(node).paddingBottom),
                last: rect(node.lastElementChild),
              })),
              installations: installations.map((node) => ({
                lines: [...node.querySelectorAll('.openclaw-mm-line')].map((line) => ({ text: line.textContent, size: style(line).fontSize, family: style(line).fontFamily, wrap: style(line).overflowWrap })),
                buttons: node.querySelectorAll('button').length,
                padding: style(node).paddingTop,
                radius: style(node).borderTopLeftRadius,
              })),
              errorColor: tasks[2].querySelector('.openclaw-mm-error') ? style(tasks[2].querySelector('.openclaw-mm-error')).color : null,
              plainColor: style(tasks[2].querySelector('.openclaw-mm-line')).color,
            };
          });
          expect(data.tasks.map((task) => task.hasBar)).toEqual([false, false, false]);
          expect(data.tasks[0].button.label).toBe('Cancel');
          expect(data.tasks[1].button.label).toBe('Import');
          expect(data.tasks[2].button).toBeNull();
          for (const task of data.tasks.slice(0, 2)) {
            expect(Math.abs(task.button.rect.right - task.button.contentRight)).toBeLessThanOrEqual(1);
            expect(task.button.rect.height).toBeCloseTo(32, 0);
          }
          expect(data.tasks[0].button.face).not.toBe(data.tasks[1].button.face);
          for (const task of data.tasks) for (const line of task.lines) expect(line.size).toBe('11px');
          expect(data.tasks[2].lines.map((line) => line.text.split('=')[0])).toEqual(['task', 'bytes', 'error']);
          expect(data.errorColor).not.toBe(data.plainColor);
          expect(data.installations).toHaveLength(2);
          for (const installation of data.installations) {
            expect(installation.buttons).toBe(0);
            expect(installation.padding).toBe('12px');
            expect(installation.radius).toBe('10px');
            expect(installation.lines).toHaveLength(2);
            for (const line of installation.lines) {
              expect(line.size).toBe('11px');
              expect(line.family.toLowerCase()).toMatch(/mono|consolas|courier/);
              expect(line.wrap).toBe('anywhere');
            }
          }
        });
      }
    }
  });
});
