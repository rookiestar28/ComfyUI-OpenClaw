import { describe, expect, it } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

// Glass needs three safety nets. Under reduced transparency, under forced colours and where the browser has no backdrop
// filter, the capsule, the Alerts popover and the dialog turn solid: the solid fallback colour, no filter, and a visible
// edge. Page text must never show through an unfiltered translucent fill. The edge is an outline drawn inside the box
// (offset -1px), not a border, so the capsule's width and the track's inner width do not move.
// The inventory below also guards the other direction: exactly these surfaces are glass, glass is never nested, and no
// fixed-position element sits inside one (a backdrop filter makes its element the containing block of fixed children).

const SHEETS = [
    { name: "core", prefix: "openclaw", glass: ["chrome", "notification-panel", "dialog"], rules: parseCssRules(readRepoFile("web/styles/openclaw_core.css")) },
    { name: "legacy", prefix: "moltbot", glass: ["chrome", "dialog"], rules: parseCssRules(readRepoFile("web/styles/openclaw_legacy_aliases.css")) },
];

const REDUCED = "@media (prefers-reduced-transparency: reduce)";
const FORCED = "@media (forced-colors: active)";
const NO_FILTER = "@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))";

function declarationsIn(rules, selector, media) {
    const found = rules.filter((rule) => rule.selector === selector && rule.media === media);
    expect(found.length, `${media} ${selector}`).toBeGreaterThan(0);
    const merged = new Map();
    for (const rule of found) for (const [property, value] of rule.declarations) merged.set(property, value);
    return merged;
}

for (const { name, prefix, glass, rules } of SHEETS) {
    describe(`glass fallbacks (${name} sheet)`, () => {
        const selectors = glass.map((suffix) => `.${prefix}-${suffix}`);

        it("reduced transparency and a missing backdrop filter give the solid fallback, no filter and an inner edge", () => {
            for (const media of [REDUCED, NO_FILTER]) {
                for (const selector of selectors) {
                    const rule = declarationsIn(rules, selector, media);
                    expect(rule.get("background"), `${media} ${selector}`).toBe(`var(--${prefix}-glass-solid)`);
                    expect(rule.get("backdrop-filter")).toBe("none");
                    expect(rule.get("-webkit-backdrop-filter")).toBe("none");
                    expect(rule.get("outline")).toBe(`1px solid var(--${prefix}-line-strong)`);
                    expect(rule.get("outline-offset")).toBe("-1px");
                }
            }
        });

        it("forced colours give the solid fallback, no filter and an edge in the system text colour", () => {
            for (const selector of selectors) {
                const rule = declarationsIn(rules, selector, FORCED);
                expect(rule.get("background"), selector).toBe(`var(--${prefix}-glass-solid)`);
                expect(rule.get("backdrop-filter")).toBe("none");
                expect(rule.get("-webkit-backdrop-filter")).toBe("none");
                expect(rule.get("outline")).toBe("1px solid CanvasText");
                expect(rule.get("outline-offset")).toBe("-1px");
            }
        });

        it("the fallbacks come after the base rules, so they win at equal specificity", () => {
            for (const selector of selectors) {
                const base = rules.findIndex((rule) => rule.selector === selector && rule.media === "");
                for (const media of [REDUCED, FORCED, NO_FILTER]) {
                    const index = rules.findIndex((rule) => rule.selector === selector && rule.media === media);
                    expect(index, `${media} ${selector}`).toBeGreaterThan(base);
                }
            }
        });

        it("exactly the capsule, the popover and the dialog are glass, and a filter is only the token or none", () => {
            const filtered = new Set();
            for (const rule of rules) {
                for (const [property, value] of rule.declarations) {
                    if (property !== "backdrop-filter" && property !== "-webkit-backdrop-filter") continue;
                    if (rule.media === "") {
                        filtered.add(rule.selector);
                        expect(value, rule.selector).toBe(`var(--${prefix}-glass-filter)`);
                    } else {
                        expect(value, `${rule.media} ${rule.selector}`).toBe("none");
                    }
                }
            }
            expect([...filtered].sort()).toEqual([...selectors].sort());
        });

        it("no glass element sits inside another and no rule fixes a descendant of one in the window", () => {
            for (const rule of rules) {
                for (const part of rule.selector.split(",").map((piece) => piece.trim())) {
                    for (const outer of selectors) {
                        if (!part.startsWith(`${outer} `)) continue;
                        for (const inner of selectors) expect(part.includes(`${inner}`) && part !== outer && part.slice(outer.length).includes(inner), part).toBe(false);
                        const fixed = rule.declarations.some(([property, value]) => property === "position" && value === "fixed");
                        expect(fixed, `${rule.media} ${part} { position: fixed }`).toBe(false);
                    }
                }
            }
        });
    });
}
