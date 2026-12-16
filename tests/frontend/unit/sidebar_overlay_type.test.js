import { describe, expect, it, vi } from "vitest";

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
    tabManager: { tabs: {}, activateTab: vi.fn(), init: vi.fn() },
}));

const { OpenClawActions } = await import("../../../web/openclaw_actions.js");

// Type of the OpenClaw-owned surfaces that sit outside .openclaw-sidebar-container. The container is the only rule that
// carries the sidebar's font stack and body size, so a surface appended to the page body (a toast, the blocked toast,
// the help modal overlay, the floating panel) or rendered in the host mount (the error boundary) inherits the host's
// font and 16 px unless its own root takes them. The stack is written once, as a token, and every owner reads the token.

const SHEETS = ["web/styles/openclaw_core.css", "web/styles/openclaw_legacy_aliases.css", "web/error_boundary.css"];
const OVERLAY_ROOTS = ["modal-overlay", "toast", "blocked-toast", "floating-panel", "error-boundary"];
const STACK_PATTERN = /-apple-system/;

const sources = Object.fromEntries(SHEETS.map((file) => [file, readRepoFile(file)]));

function selectorParts(selector) {
    return selector.split(",").map((part) => part.replace(/\s+/g, " ").trim());
}

// Every declaration of one property that a rule with exactly this selector (as one of its comma parts) writes.
function declarationsOf(rules, selector, property) {
    const values = [];
    for (const rule of rules) {
        if (!selectorParts(rule.selector).includes(selector)) continue;
        for (const [name, value] of rule.declarations) if (name === property) values.push(value);
    }
    return values;
}

const allRules = () => SHEETS.flatMap((file) => parseCssRules(sources[file]));

describe("owned overlay type: the scanner", () => {
    const fixture = parseCssRules(".a,\n.b { font-family: var(--x); }\n.a { font-size: 13px; }\n.c .a { font-size: 99px; }");

    it("matches a selector by one of its comma parts and nothing wider", () => {
        expect(declarationsOf(fixture, ".a", "font-family")).toEqual(["var(--x)"]);
        expect(declarationsOf(fixture, ".b", "font-family")).toEqual(["var(--x)"]);
        expect(declarationsOf(fixture, ".a", "font-size")).toEqual(["13px"]);
        expect(declarationsOf(fixture, ".c", "font-size")).toEqual([]);
    });
});

describe("owned overlay type: the font stack is one token", () => {
    it("is declared once per sheet, as the sans token, and nowhere else in the styles", () => {
        const coreRoot = parseCssRules(sources["web/styles/openclaw_core.css"]).filter((rule) => rule.selector === ":root");
        const legacyRoot = parseCssRules(sources["web/styles/openclaw_legacy_aliases.css"]).filter((rule) => rule.selector === ":root");
        const coreToken = coreRoot.flatMap((rule) => rule.declarations).find(([name]) => name === "--openclaw-font-sans");
        const legacyToken = legacyRoot.flatMap((rule) => rule.declarations).find(([name]) => name === "--moltbot-font-sans");
        expect(coreToken?.[1]).toMatch(STACK_PATTERN);
        expect(legacyToken?.[1]).toMatch(/^var\(--openclaw-font-sans, /);
        for (const file of SHEETS) {
            const copies = (sources[file].match(/-apple-system/g) || []).length;
            expect({ file, copies }).toEqual({ file, copies: file === "web/error_boundary.css" ? 0 : 1 });
        }
    });

    it("is read through the token by the sidebar container in both sheets", () => {
        const core = parseCssRules(sources["web/styles/openclaw_core.css"]);
        const legacy = parseCssRules(sources["web/styles/openclaw_legacy_aliases.css"]);
        expect(declarationsOf(core, ".openclaw-sidebar-container", "font-family")).toEqual(["var(--openclaw-font-sans)"]);
        expect(declarationsOf(legacy, ".moltbot-sidebar-container", "font-family")).toEqual(["var(--moltbot-font-sans)"]);
    });
});

describe("owned overlay type: every overlay root takes the family and the body size itself", () => {
    const rules = allRules();
    const tokenFamily = /^var\(--(openclaw|moltbot)-font-sans\)$/;
    const tokenSize = /^var\(--(openclaw|moltbot)-font-(sm|md)\)$/;

    for (const root of OVERLAY_ROOTS) {
        for (const prefix of ["openclaw", "moltbot"]) {
            it(`.${prefix}-${root} declares the sidebar family and a token size`, () => {
                const selector = `.${prefix}-${root}`;
                const families = declarationsOf(rules, selector, "font-family");
                const sizes = declarationsOf(rules, selector, "font-size");
                expect(families.length, `${selector} font-family`).toBeGreaterThan(0);
                expect(families.every((value) => tokenFamily.test(value)), `${selector} family ${families}`).toBe(true);
                expect(sizes.length, `${selector} font-size`).toBeGreaterThan(0);
                expect(sizes.every((value) => tokenSize.test(value)), `${selector} size ${sizes}`).toBe(true);
            });
        }
    }

    it("the error boundary title takes the section title size, not the browser default", () => {
        expect(declarationsOf(rules, ".openclaw-error-boundary h3", "font-size")).toEqual(["var(--openclaw-font-lg)"]);
        expect(declarationsOf(rules, ".moltbot-error-boundary h3", "font-size")).toEqual(["var(--openclaw-font-lg)"]);
    });

    it("no overlay root keeps a generic or unshipped family", () => {
        const text = SHEETS.map((file) => sources[file]).join("\n");
        expect(text).not.toMatch(/font-family:\s*sans-serif/);
        expect(text).not.toMatch(/'Inter'/);
    });
});

describe("owned overlay type: the blocked toast", () => {
    it("writes no font family of its own (the toast rule reads the token) and no unshipped family", () => {
        const actions = new OpenClawActions({ showBanner: vi.fn(), showConfirm: vi.fn() }, { tabs: { tabs: {}, activateTab: vi.fn() }, capabilities: { actions: {} } });
        actions._showBlockedToast("doctor", "Use the control plane.");
        const toast = document.body.querySelector(".openclaw-blocked-toast");
        expect(toast).not.toBeNull();
        expect(toast.style.fontFamily).toBe("");
        expect(toast.getAttribute("style")).not.toMatch(/Inter/);
        toast.remove();
    });
});
