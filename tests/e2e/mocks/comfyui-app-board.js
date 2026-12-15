/**
 * Mock ComfyUI app for the board harness: a host-owned (native) sidebar panel of a configurable width.
 *
 * The existing mock (`comfyui-app.js`) fixes the panel at 340 px. Board-conformance captures need the
 * same panel at 312, 373, 400, 501, 560, 600 and 800 px, so this sibling mock lays the panel out the way
 * the real host does: a flex row with a `data-panel` sidebar of `width` px and a canvas that takes the
 * rest. The existing mock and harness stay untouched.
 */
export const BOARD_HARNESS_ROW_WIDTH_PX = 1280;
export const BOARD_HARNESS_ROW_HEIGHT_PX = 900;

export function createBoardHarnessApp({ width }) {
  const settingsStore = new Map();
  const panelWidth = Math.max(1, Math.min(Number(width) || 560, BOARD_HARNESS_ROW_WIDTH_PX - 40));

  const registerSidebarTab = (tabDefinition) => {
    const root = document.getElementById('mock-sidebar-tabs');
    root.style.cssText = `display:flex; width:${BOARD_HARNESS_ROW_WIDTH_PX}px; height:${BOARD_HARNESS_ROW_HEIGHT_PX}px`;

    const panel = document.createElement('div');
    panel.className = 'side-bar-panel p-splitterpanel';
    panel.style.cssText = `flex:${panelWidth} 1 0px; min-width:0; overflow:hidden`;
    panel.setAttribute('data-panel', '');
    panel.setAttribute('data-panel-id', 'sidebar');
    panel.setAttribute('data-panel-group-id', 'canvas');

    const content = document.createElement('div');
    content.className = 'sidebar-content-container';
    content.style.cssText = 'width:100%; height:100%; min-width:0; overflow:hidden';

    const host = document.createElement('div');
    host.id = `sidebar-tab-${tabDefinition.id}`;
    host.style.height = '100%';

    content.appendChild(host);
    panel.appendChild(content);

    const canvas = document.createElement('div');
    canvas.id = 'native-canvas';
    canvas.style.cssText = `flex:${BOARD_HARNESS_ROW_WIDTH_PX - panelWidth} 1 0px; min-width:0`;

    root.replaceChildren(panel, canvas);

    window.__openclawMockSidebarTab = {
      definition: tabDefinition,
      destroy: () => tabDefinition.destroy?.(),
      render: () => tabDefinition.render(host),
    };
    tabDefinition.render(host);
  };

  return {
    ui: {
      settings: {
        addSetting: ({ id, defaultValue }) => {
          if (!settingsStore.has(id)) settingsStore.set(id, defaultValue);
        },
        getSettingValue: (id, fallback) => (settingsStore.has(id) ? settingsStore.get(id) : fallback),
      },
    },
    extensionManager: {
      sidebarTab: { registerSidebarTab },
      registerSidebarTab,
    },
    registerExtension: ({ setup }) => Promise.resolve(setup()),
  };
}
