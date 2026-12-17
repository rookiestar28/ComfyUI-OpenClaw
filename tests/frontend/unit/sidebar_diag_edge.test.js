import { describe, expect, it } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";
import { SURFACES, composite, contrast, fieldEdgeValue, parseColor } from "./support/sidebar_color_model.js";

// In the light theme the closed diagnostics row (a well on a card, both white) had no visible edge. The row takes the
// text-field ring, the one edge the redesign already holds at 3:1 over the well and every surface it sits on. The
// pair is computed here from the model, so the boundary is a measured contrast, not a typed value.

const SHEETS = [
    { name: "core", prefix: "openclaw", rules: parseCssRules(readRepoFile("web/styles/openclaw_core.css")) },
    { name: "legacy", prefix: "moltbot", rules: parseCssRules(readRepoFile("web/styles/openclaw_legacy_aliases.css")) },
];

for (const { name, prefix, rules } of SHEETS) {
    describe(`diagnostics row edge (${name} sheet)`, () => {
        it("draws the text-field ring around the row", () => {
            const found = rules.filter((rule) => rule.selector === `.${prefix}-diag-details` && rule.media === "");
            expect(found.length).toBeGreaterThan(0);
            const merged = new Map();
            for (const rule of found) for (const [property, value] of rule.declarations) merged.set(property, value);
            expect(merged.get("box-shadow")).toBe(`var(--${prefix}-shadow-field)`);
        });
    });
}

describe("diagnostics row edge: computed contrast", () => {
    for (const theme of ["dark", "light"]) {
        for (const card of ["surface-1", "surface-2"]) {
            it(`${theme}: the ring over the ${card} card reaches 3:1 against the card`, () => {
                const surface = SURFACES[theme][card];
                const ring = composite(parseColor(fieldEdgeValue(theme)), surface);
                expect(contrast(ring, surface)).toBeGreaterThanOrEqual(3);
            });
        }
        it(`${theme}: the ring reaches 3:1 against the row's own well`, () => {
            const well = SURFACES[theme].well;
            const ring = composite(parseColor(fieldEdgeValue(theme)), well);
            expect(contrast(ring, well)).toBeGreaterThanOrEqual(3);
        });
    }
});
