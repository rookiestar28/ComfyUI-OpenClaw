import { describe, expect, it } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";
import { TINT_PLACEMENTS, surfaceColor } from "./support/sidebar_color_model.js";

// Inside the capsule the mode chip and the shared banner are NOT glass: each has an opaque face, its tint composited over
// a solid colour, so its text keeps its contrast whatever scrolls under the capsule. The chip's solid is the capsule's
// solid fallback (surface-1); the banner's is the page background it had before the capsule. A tint over `transparent`
// would show the page through the glass.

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

for (const { name, prefix, rules } of SHEETS) {
    describe(`opaque faces inside the capsule (${name} sheet)`, () => {
        const mix = (color, tint, solid) => `color-mix(in srgb, var(--${prefix}-${color}) var(--${prefix}-${tint}), var(--${prefix}-${solid}))`;

        it("each mode chip is its tone tint over the solid fallback, not over transparent", () => {
            expect(declarationsOf(rules, `.${prefix}-mode-local`).get("background")).toBe(mix("tone-ok", "tint", "glass-solid"));
            expect(declarationsOf(rules, `.${prefix}-mode-split`).get("background")).toBe(mix("tone-warn", "tint", "glass-solid"));
            expect(declarationsOf(rules, `.${prefix}-mode-hardened`).get("background")).toBe(mix("tone-error", "tint", "glass-solid"));
        });

        it("the neutral chip (an unknown mode) is the neutral tint over the solid fallback", () => {
            expect(declarationsOf(rules, `.${prefix}-mode-badge`).get("background")).toBe(mix("text-1", "tint-neutral", "glass-solid"));
        });

        it("each banner is its tone tint over the page background, not over transparent", () => {
            for (const [severity, tone] of [["warning", "tone-warn"], ["info", "tone-info"], ["success", "tone-ok"], ["error", "tone-error"]]) {
                expect(declarationsOf(rules, `.${prefix}-banner-${severity}`).get("background"), severity).toBe(mix(tone, "tint-banner", "color-bg"));
            }
        });

        it("no chip or banner background is left translucent", () => {
            const selectors = [`.${prefix}-mode-badge`, `.${prefix}-mode-local`, `.${prefix}-mode-split`, `.${prefix}-mode-hardened`, ...["warning", "info", "success", "error"].map((severity) => `.${prefix}-banner-${severity}`)];
            for (const selector of selectors) expect(declarationsOf(rules, selector).get("background"), selector).not.toMatch(/transparent/);
        });
    });
}

describe("the colour model places the mode chip on the solid fallback", () => {
    it("the title bar chip sits on surface-1", () => {
        const chip = TINT_PLACEMENTS.find((placement) => placement.element === "mode badge in the title bar");
        expect(chip.surface).toBe("surface-1");
        expect(surfaceColor("dark", chip.surface)).toEqual(surfaceColor("dark", "surface-1"));
    });
});
