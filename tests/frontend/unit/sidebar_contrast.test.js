import { describe, expect, it } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

import {
    FACE_STOPS,
    FIELD_SURFACES,
    NEUTRAL_PLACEMENTS,
    SURFACES,
    TEXT,
    TINT_PLACEMENTS,
    TONE_TEXT_SURFACES,
    TONES,
    TONE_NAMES,
    composite,
    contrast,
    darkInk,
    fieldEdgePercent,
    inkFor,
    lightInkPercent,
    neutralBackground,
    parseColor,
    surfaceColor,
    tintOver,
    toward,
    withAlpha,
} from "./support/sidebar_color_model.js";

// Contrast of the sidebar redesign: every text pair at 4.5:1, every mark at 3:1,
// text on a tint measured composited over the surfaces it ACTUALLY sits on (a named table), the text-input edge at
// 3:1 over every surface a field sits on and over its own fill, and each light on-tint ink at the largest P that
// passes. A P under 80 %, or any failing pair, is a design defect to raise, not a threshold to relax; no tone,
// tint or ring value is changed to make a pair pass.

const THEMES = ["dark", "light"];
const SURFACE_KEYS = ["well", "canvas", "surface-1", "surface-2", "surface-3", "control"];

describe("sidebar contrast: the model", () => {
    it("computes the WCAG ratio (black on white is 21, equal colours are 1)", () => {
        const white = parseColor("#ffffff");
        const black = parseColor("#000000");
        expect(contrast(white, black)).toBeCloseTo(21, 5);
        expect(contrast(white, white)).toBeCloseTo(1, 5);
        expect(contrast(parseColor("#767676"), white)).toBeGreaterThan(4.5);
        expect(contrast(parseColor("#777777"), white)).toBeLessThan(4.6);
    });

    it("composites a translucent colour over a surface", () => {
        const half = composite(withAlpha(parseColor("#000000"), 0.5), parseColor("#ffffff"));
        expect(Math.round(half.r)).toBe(128);
        expect(half.a).toBe(1);
    });

    it("darkens toward black by the kept percentage", () => {
        expect(toward(parseColor("#c62828"), 100)).toEqual({ r: 198, g: 40, b: 40, a: 1 });
        expect(toward(parseColor("#c62828"), 50)).toEqual({ r: 99, g: 20, b: 20, a: 1 });
    });

    it("reproduces the reference figures for the field edge and a light tint", () => {
        // Reference figures: light black 45 % on white 3.36, 40 % 2.85; dark white 36 % on surface-1 about 3.3.
        const white = SURFACES.light.well;
        const lightRing = (p) => contrast(composite(withAlpha(parseColor("#000000"), p / 100), white), white);
        expect(lightRing(45)).toBeCloseTo(3.36, 1);
        expect(lightRing(40)).toBeCloseTo(2.85, 1);
        const surface1 = SURFACES.dark["surface-1"];
        expect(contrast(composite(withAlpha(parseColor("#ffffff"), 0.36), surface1), surface1)).toBeCloseTo(3.3, 1);
        // The plain light ok tone over its own 12 % tint on the canvas is 4.18.
        const canvas = SURFACES.light.canvas;
        const bg = composite(withAlpha(TONES.light.ok, 0.12), canvas);
        expect(contrast(TONES.light.ok, bg)).toBeCloseTo(4.18, 1);
    });
});

describe("sidebar contrast: text pairs at 4.5:1", () => {
    for (const theme of THEMES) {
        for (const [name, color] of Object.entries(TEXT[theme])) {
            for (const surface of SURFACE_KEYS) {
                it(`${theme}: ${name} on ${surface}`, () => {
                    expect(contrast(color, SURFACES[theme][surface])).toBeGreaterThanOrEqual(4.5);
                });
            }
        }
    }

    it("white text on the accent fill is at least 4.5:1", () => {
        expect(contrast(parseColor("#ffffff"), parseColor("#2468e8"))).toBeGreaterThanOrEqual(4.5);
    });

    it.each(["well", "canvas", "surface-1", "surface-2", "surface-3"])("dark accent ink on %s", (surface) => {
        expect(contrast(parseColor("#6ea8ff"), SURFACES.dark[surface])).toBeGreaterThanOrEqual(4.5);
    });

    it.each(["well", "canvas", "surface-1", "surface-2", "surface-3", "control"])("light accent ink on %s", (surface) => {
        expect(contrast(parseColor("#1a56c4"), SURFACES.light[surface])).toBeGreaterThanOrEqual(4.5);
    });
});

describe("sidebar contrast: tone text on plain surfaces at 4.5:1", () => {
    for (const theme of THEMES) {
        for (const tone of TONE_NAMES) {
            for (const surface of TONE_TEXT_SURFACES) {
                it(`${theme}: ${tone} text on ${surface}`, () => {
                    expect(contrast(TONES[theme][tone], SURFACES[theme][surface])).toBeGreaterThanOrEqual(4.5);
                });
            }
        }
    }

    it("the light ok and warn tones fail on surface-3, which is why no tone text may sit there", () => {
        expect(contrast(TONES.light.ok, SURFACES.light["surface-3"])).toBeLessThan(4.5);
        expect(contrast(TONES.light.warn, SURFACES.light["surface-3"])).toBeLessThan(4.5);
    });

    const PLAIN_TONE_TEXT = /^var\(--(openclaw|moltbot)-tone-(ok|info|warn|error)\)$/;
    const surface3Offenders = (rules, label) => rules
        .filter((rule) => rule.declarations.some(([prop, value]) => prop === "color" && PLAIN_TONE_TEXT.test(value))
            && rule.declarations.some(([prop, value]) => prop.startsWith("background") && /surface-3/.test(value)))
        .map((rule) => `${label} ${rule.selector}`);

    it("the census guard finds a plain tone colour over surface-3 (positive control)", () => {
        const rules = parseCssRules(".x { color: var(--openclaw-tone-ok); background: var(--openclaw-surface-3); }");
        expect(surface3Offenders(rules, "sample")).toEqual(["sample .x"]);
        expect(surface3Offenders(parseCssRules(".x { color: var(--openclaw-tone-ok-on-tint); background: var(--openclaw-surface-3); }"), "sample")).toEqual([]);
    });

    it("no rule puts a plain tone colour as text over surface-3", () => {
        const offenders = ["web/styles/openclaw_core.css", "web/styles/openclaw_legacy_aliases.css"]
            .flatMap((sheet) => surface3Offenders(parseCssRules(readRepoFile(sheet)), sheet));
        expect(offenders).toEqual([]);
    });
});

describe("sidebar contrast: text on a button face at 4.5:1, against the worse gradient stop", () => {
    const TEXT_ON_FACE = {
        neutral: (theme) => [["text-1", TEXT[theme]["text-1"]], ["ok on-tint ink", inkFor(theme, "ok", lightInkPercent("ok"))]],
        primary: () => [["accent-text", parseColor("#ffffff")]],
        danger: (theme) => [["danger-ink", parseColor(theme === "dark" ? "#ffa39e" : "#b3211f")]],
    };
    for (const theme of THEMES) {
        for (const [face, states] of Object.entries(FACE_STOPS[theme])) {
            for (const [name, ink] of TEXT_ON_FACE[face](theme)) {
                states.forEach((stops, index) => {
                    it(`${theme}: ${name} on the ${face} face, state ${index}`, () => {
                        for (const stop of stops) {
                            expect(contrast(ink, parseColor(stop)), `${theme} ${face} ${stop}`).toBeGreaterThanOrEqual(4.5);
                        }
                    });
                });
            }
        }
    }
});

describe("sidebar contrast: marks at 3:1", () => {
    for (const theme of THEMES) {
        for (const tone of TONE_NAMES) {
            for (const surface of ["canvas", "surface-1", "surface-2"]) {
                it(`${theme}: ${tone} status dot on ${surface}`, () => {
                    expect(contrast(TONES[theme][tone], SURFACES[theme][surface])).toBeGreaterThanOrEqual(3);
                });
            }
        }
    }
});

describe("sidebar contrast: text on a tone tint, actual placements (4.5:1 for all text on a tint)", () => {
    for (const theme of THEMES) {
        for (const tone of TONE_NAMES) {
            for (const placement of TINT_PLACEMENTS) {
                it(`${theme}: ${tone} ink on ${placement.kind} tint, ${placement.element}`, () => {
                    const ink = inkFor(theme, tone, lightInkPercent(tone));
                    const background = tintOver(theme, tone, placement);
                    expect(contrast(ink, background), `${theme} ${tone} on ${placement.surface}`).toBeGreaterThanOrEqual(4.5);
                });
            }
        }
        for (const placement of NEUTRAL_PLACEMENTS) {
            it(`${theme}: text-2 on the neutral tint, ${placement.element}`, () => {
                expect(contrast(TEXT[theme]["text-2"], neutralBackground(theme, placement))).toBeGreaterThanOrEqual(4.5);
            });
        }
    }

    it("names every placement once", () => {
        const names = TINT_PLACEMENTS.map((placement) => `${placement.element}|${placement.surface}|${placement.kind}`);
        expect(new Set(names).size).toBe(names.length);
        expect(TINT_PLACEMENTS.length).toBeGreaterThanOrEqual(4);
    });

    it.each(TONE_NAMES)("the light %s ink keeps at least 80 percent of its tone", (tone) => {
        // Under 80 % the tone is too weak to carry its ink; the design must be reviewed, not the threshold.
        expect(lightInkPercent(tone), `no P passes 4.5:1 for light ${tone}`).toBeGreaterThanOrEqual(80);
    });

    it("the dark inks are the tones, and #ff8a84 for error", () => {
        expect(darkInk("ok")).toEqual(TONES.dark.ok);
        expect(darkInk("error")).toEqual(parseColor("#ff8a84"));
    });

    it("the plain light tones fail on the canvas, which is why the ink exists", () => {
        // Guard against dropping the ink: the plain tone over its 12 % tint is under 4.5:1 on the canvas.
        const canvasTint = { surface: "canvas", kind: "chip" };
        const failing = TONE_NAMES.filter((tone) => contrast(TONES.light[tone], tintOver("light", tone, canvasTint)) < 4.5);
        expect(failing).toEqual(expect.arrayContaining(["ok", "warn", "error"]));
    });
});

describe("sidebar contrast: the text input and text area edge at 3:1", () => {
    for (const theme of THEMES) {
        it(`${theme}: the edge reaches 3:1 over every surface a field sits on and over its fill`, () => {
            const percent = fieldEdgePercent(theme);
            expect(percent).toBeGreaterThan(0);
            const base = theme === "dark" ? parseColor("#ffffff") : parseColor("#000000");
            for (const key of FIELD_SURFACES) {
                const surface = SURFACES[theme][key];
                const ring = composite(withAlpha(base, percent / 100), surface);
                expect(contrast(ring, surface), `${theme} ${key}`).toBeGreaterThanOrEqual(3);
            }
        });

        it(`${theme}: one percent less does not reach 3:1 on some surface (the value is the smallest)`, () => {
            const percent = fieldEdgePercent(theme);
            const base = theme === "dark" ? parseColor("#ffffff") : parseColor("#000000");
            const reaches = FIELD_SURFACES.every((key) => {
                const surface = SURFACES[theme][key];
                return contrast(composite(withAlpha(base, (percent - 1) / 100), surface), surface) >= 3;
            });
            expect(reaches).toBe(false);
        });
    }

    it("the field fill is the well in both themes", () => {
        expect(FIELD_SURFACES).toContain("well");
        expect(surfaceColor("light", "well")).toEqual(parseColor("#ffffff"));
    });
});

// Banner text. The design board draws the text of every banner in the primary text colour, with the tone carried by
// the tint, the ring and a tone-coloured icon, so a banner's text is --openclaw-text-1 (--moltbot-text-1 in the
// legacy sheet) for all four tones. The tint is composited over every surface a banner sits on: the canvas below the
// title bar, and a card or a list row inside a page. The on-tint inks stay for chips (the banner placement in the
// table above is kept so that the ink values do not move).
const BANNER_TONE_CLASSES = { ok: "success", info: "info", warn: "warning", error: "error" };
const BANNER_SURFACES = ["canvas", "surface-1", "surface-2"];

function bannerTextRefs(sheetText, prefix) {
    const refs = {};
    for (const rule of parseCssRules(sheetText)) {
        for (const [tone, name] of Object.entries(BANNER_TONE_CLASSES)) {
            if (rule.selector.trim() !== `.${prefix}-banner-${name}`) continue;
            const color = rule.declarations.find(([property]) => property === "color");
            refs[tone] = color ? color[1].trim() : null;
        }
    }
    return refs;
}

describe("sidebar contrast: banner text is the primary text colour (4.5:1 over the composited tint)", () => {
    for (const theme of THEMES) {
        for (const tone of TONE_NAMES) {
            for (const surface of BANNER_SURFACES) {
                it(`${theme}: text-1 on the ${tone} banner tint over ${surface}`, () => {
                    const background = tintOver(theme, tone, { kind: "banner", surface });
                    expect(contrast(TEXT[theme]["text-1"], background)).toBeGreaterThanOrEqual(4.5);
                });
            }
        }
    }

    it("the core sheet sets every banner's text to --openclaw-text-1", () => {
        expect(bannerTextRefs(readRepoFile("web/styles/openclaw_core.css"), "openclaw")).toEqual({
            ok: "var(--openclaw-text-1)",
            info: "var(--openclaw-text-1)",
            warn: "var(--openclaw-text-1)",
            error: "var(--openclaw-text-1)",
        });
    });

    it("the legacy sheet mirrors it with --moltbot-text-1", () => {
        expect(bannerTextRefs(readRepoFile("web/styles/openclaw_legacy_aliases.css"), "moltbot")).toEqual({
            ok: "var(--moltbot-text-1)",
            info: "var(--moltbot-text-1)",
            warn: "var(--moltbot-text-1)",
            error: "var(--moltbot-text-1)",
        });
    });

    it("the reader finds a tone-coloured banner text (positive control)", () => {
        const sample = ".openclaw-banner-warning { color: var(--openclaw-tone-warn-on-tint); } .openclaw-banner-info { background: red; }";
        expect(bannerTextRefs(sample, "openclaw")).toEqual({ warn: "var(--openclaw-tone-warn-on-tint)", info: null });
    });
});
