import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

// The floating panel of hosts that have no sidebar-tab API: a fixed panel on the right with a 36 px bar (a caption and a
// 28 px close button) above the content that holds the mounted UI. These tests pin its DOM, its open and close
// behaviour, the rule that the floating host sizes itself in CSS (the sidebar floor is not written inline on its
// content), and every declaration of its rules in both stylesheets.

const SVG_NS = "http://www.w3.org/2000/svg";
const CORE = "web/styles/openclaw_core.css";
const LEGACY = "web/styles/openclaw_legacy_aliases.css";

beforeEach(() => {
    document.body.replaceChildren();
});

afterEach(() => {
    document.body.replaceChildren();
});

function openPanel() {
    const ui = new OpenClawUI();
    ui.toggleFloatingPanel();
    const panel = document.body.querySelector(".openclaw-floating-panel");
    return { ui, panel, content: panel.querySelector(".openclaw-floating-content") };
}

describe("floating panel: structure", () => {
    it("holds the bar and then the content, with no inline style", () => {
        const { panel } = openPanel();

        expect([...panel.children].map((child) => child.className)).toEqual([
            "openclaw-floating-bar",
            "openclaw-floating-content",
        ]);
        expect(panel.hasAttribute("style")).toBe(false);
        expect(panel.querySelector(".openclaw-floating-bar").hasAttribute("data-openclaw-theme")).toBe(false);
    });

    it("puts the caption and then the close button in the bar", () => {
        const { panel } = openPanel();
        const bar = panel.querySelector(".openclaw-floating-bar");

        expect([...bar.children].map((child) => child.tagName)).toEqual(["SPAN", "BUTTON"]);
        const [caption, close] = bar.children;
        expect(caption.className).toBe("openclaw-floating-caption");
        expect(caption.textContent).toBe("OPENCLAW");
        expect(close.className).toBe("openclaw-floating-close");
        expect(bar.textContent).toBe("OPENCLAW");
    });

    it("makes the close button a named real button with a decorative icon and no cross character", () => {
        const { panel } = openPanel();
        const close = panel.querySelector(".openclaw-floating-close");

        expect(close.getAttribute("type")).toBe("button");
        expect(close.getAttribute("aria-label")).toBe("Close OpenClaw panel");
        expect(close.getAttribute("title")).toBe("Close");
        expect(close.textContent).toBe("");
        expect(close.children).toHaveLength(1);

        const icon = close.firstElementChild;
        expect(icon.namespaceURI).toBe(SVG_NS);
        expect(icon.tagName.toLowerCase()).toBe("svg");
        expect(icon.getAttribute("aria-hidden")).toBe("true");
        expect(icon.getAttribute("width")).toBe("12");
        expect(icon.getAttribute("height")).toBe("12");
        expect(icon.getAttribute("viewBox")).toBe("0 0 12 12");
        expect(icon.getAttribute("fill")).toBe("none");
        expect(icon.getAttribute("stroke")).toBe("currentColor");
        expect(icon.getAttribute("stroke-width")).toBe("1.5");
        expect(icon.getAttribute("stroke-linecap")).toBe("round");
        expect(icon.children).toHaveLength(1);
        expect(icon.firstElementChild.namespaceURI).toBe(SVG_NS);
        expect(icon.firstElementChild.getAttribute("d")).toBe("M2.5 2.5l7 7M9.5 2.5l-7 7");
    });
});

describe("floating panel: open, close and reopen", () => {
    it("mounts the UI into the content on open and unmounts it on close", () => {
        const { ui, panel, content } = openPanel();

        expect(panel.classList.contains("visible")).toBe(true);
        expect(content.querySelector(".openclaw-sidebar-container")).not.toBeNull();
        expect(ui.container).not.toBeNull();

        panel.querySelector(".openclaw-floating-close").click();
        expect(panel.classList.contains("visible")).toBe(false);
        expect(ui.container).toBeNull();
        expect(ui.hostContainer).toBeNull();
    });

    it("reopens through the menu toggle without creating a second panel", () => {
        const { ui, panel } = openPanel();
        panel.querySelector(".openclaw-floating-close").click();

        ui.toggleFloatingPanel();
        expect(panel.classList.contains("visible")).toBe(true);
        expect(ui.container).not.toBeNull();

        ui.toggleFloatingPanel();
        expect(panel.classList.contains("visible")).toBe(false);

        ui.toggleFloatingPanel();
        expect(document.body.querySelectorAll(".openclaw-floating-panel")).toHaveLength(1);
        expect(panel.classList.contains("visible")).toBe(true);
    });
});

describe("floating panel: the host sizes itself in CSS", () => {
    // The sidebar floor is written inline on a mounted container by the sidebar layout writer. The floating content
    // must not get it: the panel is narrower than the floor in a small window, and an inline floor would clip the
    // content instead of letting it scroll sideways.
    const INLINE_SIZING = ["min-width", "width", "flex-basis"];

    it("leaves no inline sizing on the content after open and after close", () => {
        const { panel, content } = openPanel();
        for (const property of INLINE_SIZING) expect(content.style.getPropertyValue(property)).toBe("");

        panel.querySelector(".openclaw-floating-close").click();
        for (const property of INLINE_SIZING) expect(content.style.getPropertyValue(property)).toBe("");
    });

    it("still writes the sidebar floor for a normal mount", () => {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const ui = new OpenClawUI();
        ui.mount(host);

        expect(host.style.getPropertyValue("min-width")).toBe("600px");
        ui.unmount();
    });
});

const toLegacy = (text) => text.replace(/openclaw-/g, "moltbot-");
const toCore = (text) => text.replace(/moltbot-/g, "openclaw-");

// Every declaration written by a rule with exactly this selector (one of its comma parts) in this media context.
function declarationsOf(rules, selector, media = "") {
    const merged = new Map();
    for (const rule of rules) {
        if (rule.media !== media) continue;
        const parts = rule.selector.split(",").map((part) => part.replace(/\s+/g, " ").trim());
        if (!parts.includes(selector)) continue;
        for (const [property, value] of rule.declarations) merged.set(property, value);
    }
    return merged;
}

const HOVER = "@media (hover: hover)";
const REDUCED_MOTION = "@media (prefers-reduced-motion: reduce)";

// Expected declarations per rule: selector, media context, then the exact values.
const FLOATING_RULES = [
    {
        selector: ".openclaw-floating-panel",
        media: "",
        expected: {
            display: "none",
            position: "fixed",
            top: "16px",
            right: "16px",
            bottom: "16px",
            width: "min(var(--openclaw-sidebar-min-width), calc(100vw - 32px))",
            "box-sizing": "border-box",
            "flex-direction": "column",
            outline: "1px solid transparent",
            "outline-offset": "-1px",
            "border-radius": "12px",
            overflow: "hidden",
            background: "var(--openclaw-canvas)",
            color: "var(--openclaw-text-1)",
            "box-shadow": "var(--openclaw-shadow-modal)",
            "z-index": "9000",
        },
    },
    { selector: ".openclaw-floating-panel.visible", media: "", expected: { display: "flex" } },
    {
        selector: ".openclaw-floating-bar",
        media: "",
        expected: {
            height: "36px",
            flex: "none",
            display: "flex",
            "align-items": "center",
            "justify-content": "space-between",
            padding: "0 4px 0 14px",
            background: "var(--openclaw-surface-1)",
            "border-bottom": "1px solid var(--openclaw-line-strong)",
        },
    },
    {
        selector: ".openclaw-floating-caption",
        media: "",
        expected: {
            "font-size": "var(--openclaw-font-xs)",
            "font-weight": "600",
            "letter-spacing": ".06em",
            color: "var(--openclaw-text-3)",
        },
    },
    {
        selector: ".openclaw-floating-close",
        media: "",
        expected: {
            width: "28px",
            height: "28px",
            padding: "0",
            display: "grid",
            "place-items": "center",
            border: "1px solid transparent",
            "border-radius": "7px",
            background: "var(--openclaw-face-neutral)",
            "box-shadow": "var(--openclaw-shadow-neutral)",
            color: "var(--openclaw-text-2)",
            cursor: "pointer",
        },
    },
    {
        selector: ".openclaw-floating-close:hover",
        media: HOVER,
        expected: {
            background: "var(--openclaw-face-neutral-hover)",
            color: "var(--openclaw-text-1)",
        },
    },
    {
        selector: ".openclaw-floating-close:active",
        media: "",
        expected: {
            background: "var(--openclaw-face-neutral-pressed)",
            "box-shadow": "var(--openclaw-shadow-neutral-pressed)",
            transform: "translateY(1px)",
        },
    },
    { selector: ".openclaw-floating-close:active", media: REDUCED_MOTION, expected: { transform: "none" } },
    {
        selector: ".openclaw-floating-close:focus-visible",
        media: "",
        expected: { outline: "2px solid var(--openclaw-accent)", "outline-offset": "2px", color: "var(--openclaw-text-1)" },
    },
    {
        selector: ".openclaw-floating-content",
        media: "",
        expected: {
            flex: "1",
            "min-height": "0",
            overflow: "auto",
            "overscroll-behavior": "contain",
        },
    },
];

describe("floating panel: stylesheet rules", () => {
    const core = parseCssRules(readRepoFile(CORE));
    const legacy = parseCssRules(readRepoFile(LEGACY));

    for (const { selector, media, expected } of FLOATING_RULES) {
        const label = `${media ? `${media} ` : ""}${selector}`;

        it(`core: ${label} declares exactly its values`, () => {
            const found = declarationsOf(core, selector, media);
            for (const [property, value] of Object.entries(expected)) {
                expect(found.get(property), `${label} ${property}`).toBe(value);
            }
        });

        it(`legacy twin: ${toLegacy(label)} mirrors it under the legacy names`, () => {
            const found = declarationsOf(legacy, toLegacy(selector), media);
            for (const [property, value] of Object.entries(expected)) {
                expect(toCore(found.get(property) ?? ""), `${toLegacy(label)} ${property}`).toBe(value);
            }
        });
    }

    it("draws the panel edge as an outline, with no border that would narrow the inner width", () => {
        for (const rules of [core, legacy]) {
            const prefix = rules === core ? "openclaw" : "moltbot";
            const panel = declarationsOf(rules, `.${prefix}-floating-panel`);
            expect([...panel.keys()].filter((property) => property.startsWith("border-") || property === "border")).toEqual([
                "border-radius",
            ]);
        }
    });

    it("does not override the content's minimum width", () => {
        for (const [rules, prefix] of [[core, "openclaw"], [legacy, "moltbot"]]) {
            const content = declarationsOf(rules, `.${prefix}-floating-content`);
            expect([...content.keys()].filter((property) => property.includes("min-width"))).toEqual([]);
            expect(rules.some((rule) => rule.selector.includes(`${prefix}-floating-content`) && rule.declarations.some(([, value]) => value.includes("!important")))).toBe(false);
        }
    });

    it("keeps the panel below the modal overlay", () => {
        const overlay = declarationsOf(core, ".openclaw-modal-overlay").get("z-index");
        const panel = declarationsOf(core, ".openclaw-floating-panel").get("z-index");
        expect(Number(panel)).toBeLessThan(Number(overlay));
    });
});
