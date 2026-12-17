import { describe, expect, it } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

// The textarea modifiers (fixed, page font, preview, the sized wells) and the base textarea rule have the same
// specificity, so the rule that comes LATER in the sheet wins. A modifier written before the base rule silently loses
// the min-height, resize and font it sets, and a test that only reads declarations never notices. This test reads the
// source order, and resolves one well the way the cascade does.

// parseCssRules keeps the declarations as [property, value] pairs in source order; a Map answers "does it set X" directly.
function parseSheet(path) {
    return parseCssRules(readRepoFile(path)).map((rule) => ({ ...rule, declarations: new Map(rule.declarations) }));
}

const SHEETS = [
    { name: "core", prefix: "openclaw", rules: parseSheet("web/styles/openclaw_core.css") },
    { name: "legacy", prefix: "moltbot", rules: parseSheet("web/styles/openclaw_legacy_aliases.css") },
];

const BASE_PROPERTIES = ["min-height", "resize", "font-family"];

for (const { name, prefix, rules } of SHEETS) {
    describe(`textarea cascade order (${name} sheet)`, () => {
        const baseIndexes = rules
            .map((rule, index) => ({ rule, index }))
            .filter(({ rule }) => rule.selector === `.${prefix}-textarea` && rule.media === "" && BASE_PROPERTIES.some((property) => rule.declarations.has(property)))
            .map(({ index }) => index);

        it("has the base textarea rule that sets the minimum height, the resize and the font", () => {
            expect(baseIndexes.length).toBeGreaterThan(0);
        });

        it("keeps every textarea modifier and the live preview AFTER the base rule", () => {
            const lastBase = Math.max(...baseIndexes);
            const modifiers = rules
                .map((rule, index) => ({ rule, index }))
                .filter(({ rule }) => rule.media === "" && (rule.selector.startsWith(`.${prefix}-textarea-`) || rule.selector.startsWith(`.${prefix}-stream-preview`)));
            expect(modifiers.length).toBeGreaterThan(10);
            const early = modifiers.filter(({ index }) => index < lastBase).map(({ rule }) => rule.selector);
            expect(early, "modifier rules placed before the base textarea rule lose to it").toEqual([]);
        });

        it("resolves the Planner negative well to 56 px: the sized well beats the base 60 px minimum", () => {
            const classes = new Set([`${prefix}-textarea`, `${prefix}-textarea-fixed`, `${prefix}-textarea-out-short`]);
            let minHeight = "";
            let resize = "";
            for (const rule of rules) {
                if (rule.media !== "") continue;
                const selector = rule.selector.startsWith(".") ? rule.selector.slice(1) : "";
                if (!classes.has(selector)) continue;
                if (rule.declarations.has("min-height")) minHeight = rule.declarations.get("min-height");
                if (rule.declarations.has("resize")) resize = rule.declarations.get("resize");
            }
            expect(minHeight).toBe("56px");
            expect(resize).toBe("none");
        });
    });
}
