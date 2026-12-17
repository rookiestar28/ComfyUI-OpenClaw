import { describe, expect, it } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

// Style rules of the navigation track and its keys, read from both sheets. The key family uses its own tokens
// (--openclaw-nav-*), the track takes its column count from the one custom property the track controller sets, and
// host mode no longer fixes the track's columns (the controller measures them).

const SHEETS = [
    { name: "core", prefix: "openclaw", rules: parseCssRules(readRepoFile("web/styles/openclaw_core.css")) },
    { name: "legacy", prefix: "moltbot", rules: parseCssRules(readRepoFile("web/styles/openclaw_legacy_aliases.css")) },
];

function declarationsOf(rules, selector, media = "") {
    const found = rules.filter((rule) => rule.selector === selector && rule.media === media);
    expect(found.length, `rule ${media ? `${media} ` : ""}${selector}`).toBeGreaterThan(0);
    const merged = new Map();
    for (const rule of found) for (const [property, value] of rule.declarations) merged.set(property, value);
    return merged;
}

for (const { name, prefix, rules } of SHEETS) {
    describe(`navigation rules (${name} sheet)`, () => {
        const token = (suffix) => `var(--${prefix}-${suffix})`;

        it("the track is a recessed grid whose column count comes from the measured property", () => {
            const track = declarationsOf(rules, `.${prefix}-tabs`);
            expect(track.get("display")).toBe("grid");
            expect(track.get("grid-template-columns")).toBe("repeat(var(--openclaw-nav-columns, 4), minmax(0, 1fr))");
            expect(track.get("gap")).toBe("4px");
            expect(track.get("padding")).toBe("4px");
            expect(track.get("border-radius")).toBe("10px");
            expect(track.get("background")).toBe(token("nav-track"));
            expect(track.get("box-shadow")).toBe(token("nav-track-shadow"));
            expect(track.has("border-bottom")).toBe(false);
        });

        it("a key is 44 px tall with 8 px side padding, a 6 px gap and the key tokens", () => {
            const key = declarationsOf(rules, `.${prefix}-tab`);
            expect(key.get("height")).toBe("44px");
            expect(key.get("padding")).toBe("0 8px");
            expect(key.get("gap")).toBe("6px");
            expect(key.get("border-radius")).toBe("7px");
            expect(key.get("background")).toBe(token("nav-face"));
            expect(key.get("box-shadow")).toBe(token("nav-shadow"));
            expect(key.get("color")).toBe(token("text-2"));
            expect(key.get("font-weight")).toBe("500");
            expect(key.get("font-size")).toBe(token("font-sm"));
            expect(key.get("line-height")).toBe("16px");
        });

        it("hover, pressed and selected use their own faces and shadows", () => {
            const hover = declarationsOf(rules, `.${prefix}-tab:hover`, "@media (hover: hover)");
            expect(hover.get("background")).toBe(token("nav-face-hover"));
            expect(hover.get("color")).toBe(token("text-1"));
            const pressed = declarationsOf(rules, `.${prefix}-tab:active`);
            expect(pressed.get("background")).toBe(token("nav-face-pressed"));
            expect(pressed.get("box-shadow")).toBe(token("nav-shadow-pressed"));
            expect(pressed.get("transform")).toBe("translateY(1px)");
            const selected = declarationsOf(rules, `.${prefix}-tab.active`);
            expect(selected.get("background")).toBe(token("nav-face-selected"));
            expect(selected.get("box-shadow")).toBe(token("nav-shadow-selected"));
            expect(selected.get("color")).toBe(token("text-1"));
            expect(selected.get("font-weight")).toBe("600");
        });

        it("the icon is 16 px", () => {
            expect(declarationsOf(rules, `.${prefix}-tab-icon`).get("font-size")).toBe("16px");
        });

        it("the icon owns a fixed 16 px slot, so the key geometry does not depend on the icon font", () => {
            const icon = declarationsOf(rules, `.${prefix}-tab-icon`);
            expect(icon.get("display")).toBe("inline-block");
            expect(icon.get("width")).toBe("16px");
            expect(icon.get("height")).toBe("16px");
            expect(icon.get("flex")).toBe("none");
            expect(icon.get("line-height")).toBe("16px");
            expect(icon.get("text-align")).toBe("center");
            expect(icon.get("opacity")).toBe("0.9");
        });
    });
}

describe("navigation rules: reduced motion and host mode (core only)", () => {
    const core = SHEETS[0].rules;

    it("reduced motion keeps the pressed colour and drops the 1 px move", () => {
        const motion = core.filter((rule) => rule.media === "@media (prefers-reduced-motion: reduce)" && rule.selector.includes(".openclaw-tab:active"));
        expect(motion.length).toBeGreaterThan(0);
        for (const rule of motion) {
            expect(new Map(rule.declarations).get("transform")).toBe("none");
        }
    });

    it("host mode no longer fixes the track's columns; the lab actions are a 2 x 2 grid in every layout", () => {
        const hostRules = core.filter((rule) => rule.selector.startsWith('[data-openclaw-layout="host"]'));
        const tracksInHost = hostRules.filter((rule) => /\.openclaw-tabs\b/.test(rule.selector) && rule.declarations.some(([property]) => property === "grid-template-columns"));
        expect(tracksInHost).toEqual([]);
        for (const { rules, prefix } of SHEETS) {
            const columnRules = rules.filter((rule) => rule.selector.includes(`${prefix}-lab-actions`) && rule.declarations.some(([property]) => property === "grid-template-columns"));
            // The single column source is the base rule; no host-layout rule and no viewport media query repeats it.
            expect(columnRules.map((rule) => [rule.media, rule.selector])).toEqual([["", `.${prefix}-lab-actions`]]);
            expect(new Map(columnRules[0].declarations).get("grid-template-columns")).toBe("repeat(2, minmax(0, 1fr))");
        }
    });

    it("the track controller property is the only column source the sheets read", () => {
        const text = readRepoFile("web/styles/openclaw_core.css");
        const reads = [...text.matchAll(/--openclaw-nav-columns/g)];
        expect(reads).toHaveLength(1);
    });
});
