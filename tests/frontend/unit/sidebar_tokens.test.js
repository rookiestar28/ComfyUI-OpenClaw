import { describe, expect, it } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";
import {
    REVISION_7_TOKENS,
    SAME_IN_BOTH_THEMES,
    TONE_NAMES,
    expectedTokens,
    sameValue,
} from "./support/sidebar_color_model.js";

// Token values of the sidebar redesign: the dark block and the light block equal the specified token table,
// the table itself is held in support/sidebar_color_model.js (never read back from the sheets under test), the
// derived values (the text-field edge and the on-tint inks) come from the contrast model, and every token added
// after the first table has a --moltbot-* alias in the legacy sheet.
//
// Block rules: the dark block is a rule on :root or .openclaw-sidebar-container without a theme attribute; the
// light block is a rule whose selector carries [data-openclaw-theme="light"]. Rules inside @media are not
// theme blocks.

function themeBlocks(coreText) {
    const dark = new Map();
    const light = new Map();
    for (const rule of parseCssRules(coreText)) {
        if (rule.media) continue;
        const parts = rule.selector.split(",").map((part) => part.trim());
        const isLight = parts.some((part) => /\[data-openclaw-theme=["']light["']\]/.test(part));
        const isDark = !isLight && parts.some((part) => part === ":root" || part === ".openclaw-sidebar-container");
        const target = isLight ? light : isDark ? dark : null;
        if (!target) continue;
        for (const [property, value] of rule.declarations) {
            if (property.startsWith("--openclaw-")) target.set(property.slice("--openclaw-".length), value);
        }
    }
    return { dark, light };
}

describe("sidebar tokens: the sheets equal the section 6.1 table", () => {
    const core = readRepoFile("web/styles/openclaw_core.css");
    const legacy = readRepoFile("web/styles/openclaw_legacy_aliases.css");
    const { dark, light } = themeBlocks(core);

    it("finds both theme blocks (a broken scan must not pass)", () => {
        expect(dark.size).toBeGreaterThan(20);
        expect(light.size).toBeGreaterThan(15);
    });

    for (const theme of ["dark", "light"]) {
        const expected = expectedTokens(theme);
        it.each(Object.entries(expected))(`${theme} block: --openclaw-%s`, (name, value) => {
            const block = theme === "dark" ? dark : light;
            let actual = block.get(name);
            if (actual === undefined && theme === "light" && SAME_IN_BOTH_THEMES.includes(name)) actual = dark.get(name);
            expect(actual, `--openclaw-${name} is not declared in the ${theme} block`).toBeDefined();
            expect(sameValue(actual, value), `--openclaw-${name}: sheet ${actual} vs table ${value}`).toBe(true);
        });
    }

    it("lists exactly the 12 additional tokens", () => {
        expect(REVISION_7_TOKENS).toHaveLength(12);
        expect(new Set(REVISION_7_TOKENS).size).toBe(12);
        for (const tone of TONE_NAMES) expect(REVISION_7_TOKENS).toContain(`tone-${tone}-on-tint`);
    });

    it.each(REVISION_7_TOKENS)("legacy sheet aliases --moltbot-%s to the canonical token", (name) => {
        const rules = parseCssRules(legacy).filter((rule) => rule.selector === ":root");
        const declared = new Map(rules.flatMap((rule) => rule.declarations));
        const alias = declared.get(`--moltbot-${name}`);
        expect(alias, `--moltbot-${name} is not declared in the legacy :root block`).toBeDefined();
        expect(alias.replace(/\s+/g, "")).toContain(`var(--openclaw-${name}`);
    });

    it("never defines a specified token in only one theme block", () => {
        for (const name of REVISION_7_TOKENS) {
            expect(dark.has(name), `dark block lacks --openclaw-${name}`).toBe(true);
            expect(light.has(name), `light block lacks --openclaw-${name}`).toBe(true);
        }
    });
});

describe("sidebar tokens: the comparison helper", () => {
    it("compares colours by channels and alpha and other values by text", () => {
        expect(sameValue("#FFF", "#ffffff")).toBe(true);
        expect(sameValue("rgba(255, 255, 255, 0.06)", "rgba(255,255,255,.06)")).toBe(true);
        expect(sameValue("rgba(255,255,255,.07)", "rgba(255,255,255,.06)")).toBe(false);
        expect(sameValue("14%", "14 %")).toBe(true);
        expect(sameValue("color-mix(in srgb, var(--a) 80%, black)", "color-mix(in srgb,var(--a) 80%,black)")).toBe(true);
        expect(sameValue(undefined, "#fff")).toBe(false);
    });
});
