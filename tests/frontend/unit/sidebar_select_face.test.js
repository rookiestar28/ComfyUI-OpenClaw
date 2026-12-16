import { describe, expect, it } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

// A select that carries the text-field class (the Settings page builds its Provider, Model and secret-provider
// dropdowns as `<select class="openclaw-input moltbot-input">`) must draw the select face, ring and focus state of
// `.openclaw-select`, not the text-field well. Selectors are compared by their declarations in the shipped sheets;
// the computed face in both themes is measured in the component sheet browser spec.

const FACE_PROPERTIES = ["box-sizing", "min-height", "padding", "border", "border-radius", "background", "box-shadow", "color", "font-family", "font-size", "line-height", "width"];

function selectorList(rule) {
    return rule.selector.split(",").map((part) => part.replace(/\s+/g, " ").trim()).filter(Boolean);
}

// Declarations that the rules naming exactly `selector` (alone or in a list, same media context) set, in source order.
function declarationsFor(rules, selector, state = "") {
    const merged = new Map();
    for (const rule of rules) {
        if (rule.media) continue;
        if (!selectorList(rule).includes(`${selector}${state}`)) continue;
        for (const [property, value] of rule.declarations) merged.set(property, value.replace(/\s+/g, " ").trim());
    }
    return merged;
}

function pick(declarations, properties) {
    return Object.fromEntries(properties.map((property) => [property, declarations.get(property) ?? null]));
}

const SHEETS = [
    { file: "web/styles/openclaw_core.css", prefix: "openclaw" },
    { file: "web/styles/openclaw_legacy_aliases.css", prefix: "moltbot" },
];

describe("select face: a select with the input class takes the select face", () => {
    it("the scanner reads selector lists and states (positive control)", () => {
        const rules = parseCssRules(".a, select.b { color: red; } .a:disabled { color: blue; }");
        expect(declarationsFor(rules, "select.b").get("color")).toBe("red");
        expect(declarationsFor(rules, ".a", ":disabled").get("color")).toBe("blue");
        expect(declarationsFor(rules, "select.c").size).toBe(0);
    });

    for (const { file, prefix } of SHEETS) {
        const rules = parseCssRules(readRepoFile(file));

        it(`${prefix}: the face properties of select.${prefix}-input equal those of .${prefix}-select`, () => {
            const select = pick(declarationsFor(rules, `.${prefix}-select`), FACE_PROPERTIES);
            const inputClass = pick(declarationsFor(rules, `select.${prefix}-input`), FACE_PROPERTIES);
            expect(select.background, "the select face is a token, never empty").toMatch(/face-select/);
            expect(inputClass).toEqual(select);
        });

        it(`${prefix}: the disabled face of select.${prefix}-input equals the disabled select face`, () => {
            const properties = ["background", "box-shadow", "color", "cursor"];
            const select = pick(declarationsFor(rules, `.${prefix}-select`, ":disabled"), properties);
            const inputClass = pick(declarationsFor(rules, `select.${prefix}-input`, ":disabled"), properties);
            expect(select.background).toMatch(/face-disabled/);
            expect(inputClass).toEqual(select);
        });

        it(`${prefix}: a text field keeps the field well`, () => {
            const input = declarationsFor(rules, `.${prefix}-input`);
            expect(input.get("background")).toMatch(/well/);
            expect(input.get("box-shadow")).toMatch(/shadow-field/);
        });
    }
});
