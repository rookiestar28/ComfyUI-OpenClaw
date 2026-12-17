import { describe, expect, it } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

// The native file button of a file input (the Refiner's source image field) takes the secondary button face through
// ::file-selector-button, in both sheets. A file field is a 52 px well with the button at its left (board 07).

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
    describe(`file input button (${name} sheet)`, () => {
        const token = (suffix) => `var(--${prefix}-${suffix})`;
        const button = `.${prefix}-input::file-selector-button`;

        it("draws the secondary button face, size and type", () => {
            const face = declarationsOf(rules, button);
            expect(face.get("height")).toBe("32px");
            expect(face.get("padding")).toBe("0 12px");
            expect(face.get("margin-right")).toBe("10px");
            expect(face.get("border")).toBe("0");
            expect(face.get("border-radius")).toBe("7px");
            expect(face.get("background")).toBe(token("face-neutral"));
            expect(face.get("box-shadow")).toBe(token("shadow-neutral"));
            expect(face.get("color")).toBe(token("text-1"));
            expect(face.get("font-family")).toBe("inherit");
            expect(face.get("font-size")).toBe(token("font-sm"));
            expect(face.get("font-weight")).toBe("500");
            expect(face.get("line-height")).toBe("16px");
            expect(face.get("cursor")).toBe("pointer");
        });

        it("has hover and pressed faces like the shared button", () => {
            expect(declarationsOf(rules, `.${prefix}-input:hover::file-selector-button`, "@media (hover: hover)").get("background")).toBe(token("face-neutral-hover"));
            const pressed = declarationsOf(rules, `.${prefix}-input:active::file-selector-button`);
            expect(pressed.get("background")).toBe(token("face-neutral-pressed"));
            expect(pressed.get("box-shadow")).toBe(token("shadow-neutral-pressed"));
        });

        it("a file field is a 52 px well with room for the button and its name in the secondary text colour", () => {
            const field = declarationsOf(rules, `input[type="file"].${prefix}-input`);
            expect(field.get("min-height")).toBe("52px");
            expect(field.get("padding")).toBe("10px 6px 10px 10px");
            expect(field.get("color")).toBe(token("text-2"));
            expect(field.get("cursor")).toBe("pointer");
        });

        it("a disabled file field keeps the disabled face on its button", () => {
            const disabled = declarationsOf(rules, `.${prefix}-input:disabled::file-selector-button`);
            expect(disabled.get("background")).toBe(token("face-disabled"));
            expect(disabled.get("box-shadow")).toBe(token("shadow-disabled"));
            expect(disabled.get("color")).toBe(token("text-disabled"));
            expect(disabled.get("cursor")).toBe("not-allowed");
        });
    });
}
