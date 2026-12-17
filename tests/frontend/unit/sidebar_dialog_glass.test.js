import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

// Every API call of the pages answers "not ok" with empty data: these tests read the markup the page draws first.
vi.mock("../../../web/openclaw_api.js", () => {
    const answer = async () => ({ ok: false, error: "unused", data: {} });
    const api = new Proxy(
        { _path: (path) => path },
        { get: (target, name) => (name in target ? target[name] : vi.fn(answer)) },
    );
    return { openclawApi: api };
});

const { LibraryTab } = await import("../../../web/tabs/library_tab.js");

// The Edit Preset dialog is a glass popover over the dimmed page: the same fill and filter as the capsule, the glass edge
// with the deeper drop of a floating dialog, and the solid fallback under the reduced-transparency rules. It lives in
// the page, never inside the capsule, so glass is never nested; the dimmed scrim stays a plain scrim.

const SHEETS = [
    { name: "core", prefix: "openclaw", text: readRepoFile("web/styles/openclaw_core.css") },
    { name: "legacy", prefix: "moltbot", text: readRepoFile("web/styles/openclaw_legacy_aliases.css") },
].map((sheet) => ({ ...sheet, rules: parseCssRules(sheet.text) }));

function declarationsOf(rules, selector, media = "") {
    const found = rules.filter((rule) => rule.selector === selector && rule.media === media);
    expect(found.length, `rule ${selector}`).toBeGreaterThan(0);
    const merged = new Map();
    for (const rule of found) for (const [property, value] of rule.declarations) merged.set(property, value);
    return merged;
}

function themeBlocks(rules) {
    const dark = new Map();
    const light = new Map();
    for (const rule of rules) {
        if (rule.media) continue;
        const parts = rule.selector.split(",").map((part) => part.trim());
        const isLight = parts.some((part) => /\[data-openclaw-theme=["']light["']\]/.test(part));
        const isDark = !isLight && parts.some((part) => part === ":root" || part === ".openclaw-sidebar-container");
        const target = isLight ? light : isDark ? dark : null;
        if (!target) continue;
        for (const [property, value] of rule.declarations) target.set(property, value);
    }
    return { dark, light };
}

beforeEach(() => {
    document.body.replaceChildren();
    localStorage.clear();
});

for (const { name, prefix, rules } of SHEETS) {
    describe(`Edit Preset dialog glass (${name} sheet)`, () => {
        const token = (suffix) => `var(--${prefix}-${suffix})`;

        it("takes the glass fill and filter of the capsule and its own deeper-drop shadow", () => {
            const dialog = declarationsOf(rules, `.${prefix}-dialog`);
            expect(dialog.get("background")).toBe(token("glass-fill"));
            expect(dialog.get("backdrop-filter")).toBe(token("glass-filter"));
            expect(dialog.get("-webkit-backdrop-filter")).toBe(token("glass-filter"));
            expect(dialog.get("box-shadow")).toBe(token("glass-shadow-lift"));
            expect(dialog.get("border-radius")).toBe("16px");
        });

        it("the lift shadow is the glass edge with the board's 18/40 drop in dark and the light modal drop in light", () => {
            const blocks = themeBlocks(rules);
            expect(blocks.dark.get(`--${prefix}-glass-shadow-lift`)).toMatch(/inset 0 1px 0 rgba\(255,\s*255,\s*255,\s*\.22\), inset 0 0 0 1px rgba\(255,\s*255,\s*255,\s*\.07\), 0 18px 40px rgba\(0,\s*0,\s*0,\s*\.5\)/);
            expect(blocks.light.get(`--${prefix}-glass-shadow-lift`)).toBe("inset 0 1px 0 rgba(255,255,255,.9), inset 0 0 0 1px rgba(0,0,0,.06), 0 12px 32px rgba(0,0,0,.12)");
        });

        it("the scrim stays a plain dim layer and the title and labels read in the primary ink", () => {
            const scrim = declarationsOf(rules, `.${prefix}-dialog-scrim`);
            expect(scrim.get("background")).toBe(token("scrim"));
            expect(scrim.has("backdrop-filter")).toBe(false);
            expect(declarationsOf(rules, `.${prefix}-dialog-title`).get("color")).toBe(token("text-1"));
            expect(declarationsOf(rules, `.${prefix}-dialog .${prefix}-label`).get("color")).toBe(token("text-1"));
        });
    });
}

describe("Edit Preset dialog placement", () => {
    it("is part of the page, never inside the capsule", async () => {
        const container = document.createElement("div");
        document.body.appendChild(container);
        await LibraryTab.render(container);
        const dialog = container.querySelector("#lib-editor");
        expect(dialog).not.toBeNull();
        expect(dialog.closest(".openclaw-chrome")).toBeNull();
        expect(dialog.querySelector(".openclaw-chrome")).toBeNull();
    });
});
