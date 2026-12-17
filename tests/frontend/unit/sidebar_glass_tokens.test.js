import { describe, expect, it } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";
import {
    GLASS,
    SURFACES,
    TEXT,
    TINT,
    TONE_NAMES,
    TONES,
    composite,
    contrast,
    darkInk,
    lightInkPercent,
    inkFor,
    parseColor,
    withAlpha,
} from "./support/sidebar_color_model.js";

// Glass material (plan 6.4, acceptance A1): the Liquid Glass tokens of both themes and their contrast.
//
// Method (sibling plan 8.3, no blur): the glass fill is composited over pure black and over pure white, and every text
// or mark that sits on glass, is compared with the WORSE of the two; the mode chip is measured on its opaque face (below). Text needs 4.55
// (4.5 plus the 0.05 margin the planner ruled), a mark 3.05 (3 plus the margin). The fill opacity starts at the board's
// 0.80 and rises by 0.01 until every pair clears; the token must equal that step, so a later token or palette change
// cannot leave the glass failing silently. Tertiary text (text-3, fg-muted) is never text on glass: it appears below
// only as a non-text mark.

const TEXT_MIN = 4.55;
const MARK_MIN = 3.05;
const BACKDROPS = [parseColor("#000000"), parseColor("#ffffff")];
const THEMES = ["dark", "light"];

function themeBlocks(text) {
    const dark = new Map();
    const light = new Map();
    for (const rule of parseCssRules(text)) {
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

const SHEETS = [
    { name: "core", prefix: "openclaw", blocks: themeBlocks(readRepoFile("web/styles/openclaw_core.css")) },
    { name: "legacy", prefix: "moltbot", blocks: themeBlocks(readRepoFile("web/styles/openclaw_legacy_aliases.css")) },
];

// What sits on glass, per theme. text: [label, colour]; marks: [label, colour].
function placements(theme) {
    const text = [
        ["the title (text-1)", TEXT[theme]["text-1"]],
        ["the version (text-2)", TEXT[theme]["text-2"]],
        ["the popover title (text-1)", TEXT[theme]["text-1"]],
        ["the popover subtitle and empty text (text-2)", TEXT[theme]["text-2"]],
        ["the dialog title and labels (text-1)", TEXT[theme]["text-1"]],
        ["the dialog note (text-2)", TEXT[theme]["text-2"]],
    ];
    const marks = TONE_NAMES.map((tone) => [`the ${tone} status dot`, TONES[theme][tone]]);
    marks.push(["the neutral status dot (text-3, a mark)", TEXT[theme]["text-3"]]);
    return { text, marks };
}

// The mode chip inside the capsule has an OPAQUE face (design ruling): its tint composited over the solid
// fallback (--openclaw-glass-solid, surface-1), never over the glass. Its contrast therefore does not depend on what
// scrolls under the capsule; a bright tone ink on a translucent tint cannot hold 4.5:1 over a pure white (dark) or pure
// black (light) backdrop at any fill that still reads as glass. Returns [label, ink, face] for each tone.
function chipPairs(theme) {
    return TONE_NAMES.map((tone) => {
        const ink = theme === "dark" ? darkInk(tone) : inkFor("light", tone, lightInkPercent(tone));
        const face = composite(withAlpha(TONES[theme][tone], TINT[theme].chip / 100), SURFACES[theme]["surface-1"]);
        return [`the ${tone} mode chip text and dot on the opaque chip face`, ink, face];
    });
}

function clears(theme, fill) {
    const glass = (backdrop) => composite(fill, backdrop);
    const { text, marks } = placements(theme);
    for (const backdrop of BACKDROPS) {
        const surface = glass(backdrop);
        for (const [, ink] of text) if (contrast(ink, surface) < TEXT_MIN) return false;
        for (const [, ink] of marks) if (contrast(ink, surface) < MARK_MIN) return false;
    }
    return true;
}

function lowestStep(theme) {
    const base = GLASS[theme];
    for (let percent = 80; percent <= 100; percent += 1) {
        if (clears(theme, withAlpha(base, percent / 100))) return percent / 100;
    }
    return null;
}

describe("glass contrast over black and over white (A1)", () => {
    for (const theme of THEMES) {
        it(`${theme}: the opacity step is found and the token equals it`, () => {
            const step = lowestStep(theme);
            expect(step, "some opacity up to 1.00 clears every pair").not.toBeNull();
            expect(GLASS[theme].a).toBeCloseTo(step, 5);
        });

        for (const backdrop of BACKDROPS) {
            const where = backdrop.r === 0 ? "over black" : "over white";
            const surface = composite(GLASS[theme], backdrop);
            const { text, marks } = placements(theme);
            for (const [label, ink] of text) {
                it(`${theme}, ${where}: ${label} is at least ${TEXT_MIN}`, () => {
                    expect(contrast(ink, surface)).toBeGreaterThanOrEqual(TEXT_MIN);
                });
            }
            for (const [label, ink] of marks) {
                it(`${theme}, ${where}: ${label} is at least ${MARK_MIN}`, () => {
                    expect(contrast(ink, surface)).toBeGreaterThanOrEqual(MARK_MIN);
                });
            }
        }

        for (const [label, ink, face] of chipPairs(theme)) {
            it(`${theme}: ${label} is at least ${TEXT_MIN}, whatever is under the capsule`, () => {
                expect(contrast(ink, face)).toBeGreaterThanOrEqual(TEXT_MIN);
            });
        }
    }

    it("one hundredth less opacity fails some pair in the theme that had to rise (the step is the lowest)", () => {
        for (const theme of THEMES) {
            const step = lowestStep(theme);
            if (step > 0.8) expect(clears(theme, withAlpha(GLASS[theme], Math.round((step - 0.01) * 100) / 100))).toBe(false);
        }
    });
});

for (const { name, prefix, blocks } of SHEETS) {
    describe(`glass tokens (${name} sheet)`, () => {
        it("defines the fill, filter, shadow and solid fallback for the dark and the light theme", () => {
            for (const theme of THEMES) {
                for (const token of ["fill", "filter", "shadow", "solid"]) {
                    expect(blocks[theme].has(`--${prefix}-glass-${token}`), `${theme} ${token}`).toBe(true);
                }
            }
        });

        it("the dark and light fills are the board colours at the computed opacity", () => {
            for (const theme of THEMES) {
                const raw = blocks[theme].get(`--${prefix}-glass-fill`);
                const inner = name === "legacy" && theme === "dark" ? /var\(--openclaw-glass-fill,\s*(.+)\)$/.exec(raw)?.[1] ?? raw : raw;
                const fill = parseColor(inner);
                expect(fill, `${theme} fill ${raw}`).not.toBeNull();
                expect(fill.r).toBe(GLASS[theme].r);
                expect(fill.g).toBe(GLASS[theme].g);
                expect(fill.b).toBe(GLASS[theme].b);
                expect(fill.a).toBeCloseTo(GLASS[theme].a, 5);
            }
        });

        it("the filter is blur 24 px with saturate 180 % in both themes (plan 6.4, no theme split)", () => {
            for (const theme of THEMES) {
                expect(blocks[theme].get(`--${prefix}-glass-filter`)).toMatch(/blur\(24px\) saturate\(180%\)/);
            }
        });

        it("the edge and shadow are the board values", () => {
            expect(blocks.dark.get(`--${prefix}-glass-shadow`)).toMatch(/inset 0 1px 0 rgba\(255,\s*255,\s*255,\s*\.22\), inset 0 0 0 1px rgba\(255,\s*255,\s*255,\s*\.07\), 0 10px 24px rgba\(0,\s*0,\s*0,\s*\.35\)/);
            expect(blocks.light.get(`--${prefix}-glass-shadow`)).toBe("inset 0 1px 0 rgba(255,255,255,.9), inset 0 0 0 1px rgba(0,0,0,.06), 0 10px 24px rgba(0,0,0,.12)");
        });

        it("the solid fallback is the surface-1 token", () => {
            for (const theme of THEMES) expect(blocks[theme].get(`--${prefix}-glass-solid`)).toMatch(new RegExp(`var\\(--${prefix}-surface-1`));
        });
    });
}
