import { describe, expect, it } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";
import { contrast, expectedTokens, parseColor } from "./support/sidebar_color_model.js";
import { gradientStops, normalizeValue } from "./support/sidebar_nav_model.js";

// Generic segmented key tokens (list filters): a flatter key than the navigation keys, with its own family
// (--openclaw-seg-*). The dark values are the filter row of the Approvals and Jobs board; no board draws a light
// segmented key, so the light values are derived in the style of the light navigation column and are pinned here
// with their contrast floors. The legacy sheet aliases each token (dark) and redeclares it for the light theme.

const SEG_NAMES = [
    "seg-track",
    "seg-track-shadow",
    "seg-face",
    "seg-face-shadow",
    "seg-face-selected",
    "seg-face-selected-shadow",
];

const SEG_TOKENS = {
    dark: {
        "seg-track": "#0c0d0f",
        "seg-track-shadow": "inset 0 1px 3px rgba(0,0,0,.7), 0 1px 0 rgba(255,255,255,.06)",
        "seg-face": "linear-gradient(#26272b, #1e1f22)",
        "seg-face-shadow": "inset 0 1px 0 rgba(255,255,255,.07), 0 0 0 1px rgba(0,0,0,.4)",
        "seg-face-selected": "linear-gradient(#52545d, #3c3e45)",
        "seg-face-selected-shadow": "inset 0 0 0 1.5px var(--openclaw-accent-ink), inset 0 1px 0 rgba(255,255,255,.22), 0 0 0 1px rgba(0,0,0,.5), 0 2px 4px rgba(0,0,0,.5)",
    },
    light: {
        "seg-track": "#dfe1e7",
        "seg-track-shadow": "inset 0 1px 3px rgba(0,0,0,.18), 0 1px 0 #fff",
        "seg-face": "linear-gradient(#ffffff, #f1f2f5)",
        "seg-face-shadow": "inset 0 1px 0 #fff, 0 0 0 1px rgba(0,0,0,.14)",
        "seg-face-selected": "linear-gradient(#ffffff, #e6e8ed)",
        "seg-face-selected-shadow": "inset 0 0 0 1.5px var(--openclaw-accent-ink), inset 0 1px 0 #fff, 0 0 0 1px rgba(0,0,0,.18), 0 2px 4px rgba(0,0,0,.14)",
    },
};

// Floors: text on the face and the selected face are WCAG AA for normal text; the ring is a 3:1 non-text mark.
const FLOORS = { secondaryOnFace: 4.5, primaryOnSelected: 4.5, ring: 3 };

const core = parseCssRules(readRepoFile("web/styles/openclaw_core.css"));
const legacy = parseCssRules(readRepoFile("web/styles/openclaw_legacy_aliases.css"));
const LIGHT = ".openclaw-sidebar-container[data-openclaw-theme=\"light\"]";
const LEGACY_LIGHT = ".moltbot-sidebar-container[data-openclaw-theme=\"light\"]";

function variablesOf(rules, predicate) {
    const variables = new Map();
    for (const rule of rules) {
        if (!predicate(rule)) continue;
        for (const [property, value] of rule.declarations) {
            if (property.startsWith("--")) variables.set(property, value);
        }
    }
    return variables;
}

const darkCore = variablesOf(core, (rule) => rule.selector === ":root");
const lightCore = variablesOf(core, (rule) => rule.selector.startsWith(LIGHT));
const darkLegacy = variablesOf(legacy, (rule) => rule.selector === ":root");
const lightLegacy = variablesOf(legacy, (rule) => rule.selector.startsWith(LEGACY_LIGHT));

describe("segmented key tokens: values", () => {
    for (const theme of ["dark", "light"]) {
        const variables = theme === "dark" ? darkCore : lightCore;
        for (const name of SEG_NAMES) {
            it(`${theme} --openclaw-${name} equals the reference table`, () => {
                const actual = variables.get(`--openclaw-${name}`);
                expect(actual, `--openclaw-${name} is declared in the ${theme} block`).toBeDefined();
                expect(normalizeValue(actual)).toBe(normalizeValue(SEG_TOKENS[theme][name]));
            });
        }
    }
});

describe("segmented key tokens: legacy aliases", () => {
    for (const name of SEG_NAMES) {
        it(`--moltbot-${name} aliases the core token (dark) and is redeclared for the light theme`, () => {
            const dark = darkLegacy.get(`--moltbot-${name}`);
            expect(dark, `--moltbot-${name} is declared`).toBeDefined();
            expect(normalizeValue(dark)).toBe(normalizeValue(`var(--openclaw-${name}, ${SEG_TOKENS.dark[name]})`));
            const light = lightLegacy.get(`--moltbot-${name}`);
            expect(light, `--moltbot-${name} is redeclared for the light theme`).toBeDefined();
            expect(normalizeValue(light)).toBe(normalizeValue(SEG_TOKENS.light[name].replaceAll("--openclaw-", "--moltbot-")));
        });
    }
});

describe("segmented key tokens: contrast at the worst stop", () => {
    for (const theme of ["dark", "light"]) {
        const tokens = expectedTokens(theme);
        const text1 = parseColor(tokens["text-1"]);
        const text2 = parseColor(tokens["text-2"]);
        const ring = parseColor(tokens["accent-ink"]);

        it(`${theme}: secondary text on every stop of the key face is at least ${FLOORS.secondaryOnFace}`, () => {
            for (const stop of gradientStops(SEG_TOKENS[theme]["seg-face"])) {
                expect(contrast(text2, parseColor(stop)), `text-2 on ${stop}`).toBeGreaterThanOrEqual(FLOORS.secondaryOnFace);
            }
        });

        it(`${theme}: primary text on every stop of the selected face is at least ${FLOORS.primaryOnSelected}`, () => {
            for (const stop of gradientStops(SEG_TOKENS[theme]["seg-face-selected"])) {
                expect(contrast(text1, parseColor(stop)), `text-1 on ${stop}`).toBeGreaterThanOrEqual(FLOORS.primaryOnSelected);
            }
        });

        it(`${theme}: the selected ring is at least ${FLOORS.ring}:1 against every selected stop and against the track`, () => {
            for (const stop of gradientStops(SEG_TOKENS[theme]["seg-face-selected"])) {
                expect(contrast(ring, parseColor(stop)), `ring on ${stop}`).toBeGreaterThanOrEqual(FLOORS.ring);
            }
            expect(contrast(ring, parseColor(SEG_TOKENS[theme]["seg-track"]))).toBeGreaterThanOrEqual(FLOORS.ring);
        });

        it(`${theme}: the selected face differs from the plain face`, () => {
            expect(normalizeValue(SEG_TOKENS[theme]["seg-face-selected"])).not.toBe(normalizeValue(SEG_TOKENS[theme]["seg-face"]));
        });
    }
});
