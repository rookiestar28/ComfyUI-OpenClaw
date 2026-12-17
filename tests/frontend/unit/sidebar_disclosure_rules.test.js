import { describe, expect, it } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

// Board 05 draws each disclosure header as a 44 px button: chevron first at 14 px, an 8 px gap, the title at 14/20
// weight 600 in the primary text colour, the whole row clickable. The rule styles the existing header class on the
// button, in both sheets, and adds no class.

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
    describe(`disclosure header rules (${name} sheet)`, () => {
        const token = (suffix) => `var(--${prefix}-${suffix})`;
        const header = `.${prefix}-collapsible-header`;

        it("is a 44 px row with an 8 px gap, 14/20 weight 600 title in the primary colour", () => {
            const rule = declarationsOf(rules, header);
            expect(rule.get("display")).toBe("flex");
            expect(rule.get("align-items")).toBe("center");
            expect(rule.get("gap")).toBe("8px");
            expect(rule.get("box-sizing")).toBe("border-box");
            expect(rule.get("width")).toBe("100%");
            expect(rule.get("height")).toBe("44px");
            expect(rule.get("padding")).toBe("0 4px");
            expect(rule.get("border")).toBe("0");
            expect(rule.get("background")).toBe("none");
            expect(rule.get("color")).toBe(token("text-1"));
            expect(rule.get("font-family")).toBe("inherit");
            expect(rule.get("font-size")).toBe(token("font-lg"));
            expect(rule.get("line-height")).toBe("20px");
            expect(rule.get("font-weight")).toBe("600");
            expect(rule.get("text-align")).toBe("left");
            expect(rule.get("cursor")).toBe("pointer");
        });

        it("draws the chevron in the secondary colour and keeps a visible keyboard focus", () => {
            expect(declarationsOf(rules, `${header} svg`).get("color")).toBe(token("text-2"));
            const focus = declarationsOf(rules, `${header}:focus-visible`);
            expect(focus.get("outline")).toBe(`2px solid ${token("accent")}`);
        });
    });
}
