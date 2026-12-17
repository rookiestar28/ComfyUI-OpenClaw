import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

vi.mock("../../../web/openclaw_api.js", () => ({
    openclawApi: {
        getCapabilities: vi.fn(async () => ({ ok: false })),
        getHealth: vi.fn(() => new Promise(() => {})),
        subscribeEvents: vi.fn(() => ({ close: vi.fn() })),
        fetch: vi.fn(async () => ({ ok: false })),
        _path: vi.fn((path) => path),
    },
}));

vi.mock("../../../web/openclaw_tabs.js", () => ({
    tabManager: {
        tabs: {},
        activateTab: vi.fn(),
        init: vi.fn(),
        releaseTrack: vi.fn(),
    },
}));

const { OpenClawUI } = await import("../../../web/openclaw_ui.js");
const { tabManager } = await import("../../../web/openclaw_tabs.js");

// The capsule: the title bar and the tab track sit in ONE element above the page, out of the page's flow. The page
// scrolls under it, so every page pads its first content clear of the capsule (sidebar_page_clearance.test.js). These
// tests pin the structure and the capsule rules of both sheets.

const SHEETS = [
    { name: "core", prefix: "openclaw", rules: parseCssRules(readRepoFile("web/styles/openclaw_core.css")) },
    { name: "legacy", prefix: "moltbot", rules: parseCssRules(readRepoFile("web/styles/openclaw_legacy_aliases.css")) },
];

function declarationsOf(rules, selector, media = "") {
    const found = rules.filter((rule) => rule.selector === selector && rule.media === media);
    expect(found.length, `rule ${selector}`).toBeGreaterThan(0);
    const merged = new Map();
    for (const rule of found) for (const [property, value] of rule.declarations) merged.set(property, value);
    return merged;
}

beforeEach(() => {
    document.body.replaceChildren();
    tabManager.init.mockClear();
});

function mounted() {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const ui = new OpenClawUI();
    ui.mount(container);
    return { ui, root: container.querySelector(".openclaw-sidebar-container") };
}

describe("capsule structure", () => {
    it("holds the title bar and then the track, and sits before the Alerts panel and the page content", () => {
        const { ui, root } = mounted();
        const chrome = root.querySelector(".openclaw-chrome");
        expect(chrome).not.toBeNull();
        expect(chrome.parentElement).toBe(root);
        expect([...chrome.children].map((node) => node.classList[0])).toEqual(["openclaw-header", "openclaw-tabs"]);
        expect([...root.children].map((node) => node.classList[0])).toEqual(["openclaw-chrome", "openclaw-notification-panel", "openclaw-content"]);
        ui.unmount();
    });

    it("carries the legacy twin class and no inline style", () => {
        const { ui, root } = mounted();
        const chrome = root.querySelector(".openclaw-chrome");
        expect(chrome.classList.contains("moltbot-chrome")).toBe(true);
        expect(chrome.hasAttribute("style")).toBe(false);
        ui.unmount();
    });

    it("hands the tab manager the track inside the capsule and the page content", () => {
        const { ui, root } = mounted();
        expect(tabManager.init).toHaveBeenCalledTimes(1);
        const [track, content] = tabManager.init.mock.calls[0];
        expect(track).toBe(root.querySelector(".openclaw-chrome > .openclaw-tabs"));
        expect(content).toBe(root.querySelector(":scope > .openclaw-content"));
        ui.unmount();
    });

    it("keeps the title bar element ids and the Alerts toggle inside the capsule", () => {
        const { ui, root } = mounted();
        const chrome = root.querySelector(".openclaw-chrome");
        expect(chrome.querySelector(".openclaw-header .openclaw-title").textContent).toBe("OpenClaw");
        expect(chrome.querySelector(".openclaw-notification-toggle")).not.toBeNull();
        expect(root.querySelector(":scope > .openclaw-notification-panel")).not.toBeNull();
        ui.unmount();
    });
});

for (const { name, prefix, rules } of SHEETS) {
    describe(`capsule rules (${name} sheet)`, () => {
        const token = (suffix) => `var(--${prefix}-${suffix})`;

        it("floats 8 px in from the top and sides above the page, 16 px round, in the glass material", () => {
            const chrome = declarationsOf(rules, `.${prefix}-chrome`);
            expect(chrome.get("position")).toBe("absolute");
            expect(chrome.get("top")).toBe("8px");
            expect(chrome.get("left")).toBe("8px");
            expect(chrome.get("right")).toBe("8px");
            expect(chrome.get("z-index")).toBe("10");
            expect(chrome.get("box-sizing")).toBe("border-box");
            expect(chrome.get("border-radius")).toBe("16px");
            expect(chrome.get("padding")).toBe("0 8px 8px");
            expect(chrome.get("background")).toBe(token("glass-fill"));
            expect(chrome.get("backdrop-filter")).toBe(token("glass-filter"));
            expect(chrome.get("-webkit-backdrop-filter")).toBe(token("glass-filter"));
            expect(chrome.get("box-shadow")).toBe(token("glass-shadow"));
        });

        it("the title bar inside it has no fill, no bottom line and 6 px side padding", () => {
            const header = declarationsOf(rules, `.${prefix}-header`);
            expect(header.get("background")).toBe("transparent");
            expect(header.has("border-bottom")).toBe(false);
            expect(header.get("padding")).toBe("0 6px");
        });

        it("the track has no outer margin: the capsule's padding places it", () => {
            expect(declarationsOf(rules, `.${prefix}-tabs`).get("margin")).toBe("0");
        });

        it("a banner in the capsule lines up with the track (no side margin)", () => {
            expect(declarationsOf(rules, `.${prefix}-chrome .${prefix}-banner`).get("margin")).toBe("8px 0 0");
        });

        it("no page, panel or scroll-area rule creates a stacking context that would trap the scrim under the capsule", () => {
            const SELECTOR = new RegExp(`\\.${prefix}-(tab-pane|panel|scroll-area)\\b`);
            const FORBIDDEN = ["transform", "filter", "backdrop-filter", "perspective", "isolation", "will-change", "contain", "mix-blend-mode"];
            for (const rule of rules) {
                if (!rule.selector.split(",").some((part) => SELECTOR.test(part.trim()))) continue;
                for (const [property, value] of rule.declarations) {
                    expect(FORBIDDEN.includes(property) && value !== "none" && value !== "auto", `${rule.selector} { ${property}: ${value} }`).toBe(false);
                    if (property === "opacity") expect(Number.parseFloat(value), `${rule.selector} opacity`).toBeGreaterThanOrEqual(1);
                }
            }
        });
    });
}

describe("layers above the page", () => {
    const core = parseCssRules(readRepoFile("web/styles/openclaw_core.css"));
    const zOf = (selector) => declarationsOf(core, selector).get("z-index");

    it("orders the content, the capsule, the Alerts popover, the dialog scrim and the modal overlay", () => {
        expect(zOf(".openclaw-content")).toBeUndefined();
        expect(Number(zOf(".openclaw-chrome"))).toBe(10);
        expect(Number(zOf(".openclaw-notification-panel"))).toBe(20);
        expect(Number(zOf(".openclaw-dialog-scrim"))).toBe(30);
        expect(Number(zOf(".openclaw-modal-overlay"))).toBe(9999);
    });
});
