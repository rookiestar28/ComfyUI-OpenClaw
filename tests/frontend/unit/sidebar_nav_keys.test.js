import { describe, expect, it } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";
import { NAV_CONTRAST, NAV_TOKENS, NAV_TOKEN_NAMES, gradientStops, normalizeValue } from "./support/sidebar_nav_model.js";
import { contrast, expectedTokens, parseColor } from "./support/sidebar_color_model.js";

// Navigation key tokens: the key family has its own tokens, separate from the generic segmented key used by the
// list filters. Values equal the reference table in support/sidebar_nav_model.js in both themes; the legacy sheet
// aliases each token (dark) and redeclares it for the light theme; the contrast floors hold at the worst stop of
// every face.

const core = parseCssRules(readRepoFile("web/styles/openclaw_core.css"));
const legacy = parseCssRules(readRepoFile("web/styles/openclaw_legacy_aliases.css"));

const LIGHT_SELECTOR_START = ".openclaw-sidebar-container[data-openclaw-theme=\"light\"]";
const LEGACY_LIGHT_SELECTOR_START = ".moltbot-sidebar-container[data-openclaw-theme=\"light\"]";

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
const lightCore = variablesOf(core, (rule) => rule.selector.startsWith(LIGHT_SELECTOR_START));
const darkLegacy = variablesOf(legacy, (rule) => rule.selector === ":root");
const lightLegacy = variablesOf(legacy, (rule) => rule.selector.startsWith(LEGACY_LIGHT_SELECTOR_START));

describe("navigation key tokens: values", () => {
    for (const theme of ["dark", "light"]) {
        const variables = theme === "dark" ? darkCore : lightCore;
        for (const name of NAV_TOKEN_NAMES) {
            it(`${theme} --openclaw-${name} equals the reference table`, () => {
                const actual = variables.get(`--openclaw-${name}`);
                expect(actual, `--openclaw-${name} is declared in the ${theme} block`).toBeDefined();
                expect(normalizeValue(actual)).toBe(normalizeValue(NAV_TOKENS[theme][name]));
            });
        }
    }
});

describe("navigation key tokens: legacy aliases", () => {
    for (const name of NAV_TOKEN_NAMES) {
        it(`--moltbot-${name} aliases the core token in the dark block with the dark value as fallback`, () => {
            const actual = darkLegacy.get(`--moltbot-${name}`);
            expect(actual, `--moltbot-${name} is declared`).toBeDefined();
            expect(normalizeValue(actual)).toBe(normalizeValue(`var(--openclaw-${name}, ${NAV_TOKENS.dark[name]})`));
        });
        it(`--moltbot-${name} is redeclared with the light value in the light block`, () => {
            const actual = lightLegacy.get(`--moltbot-${name}`);
            expect(actual, `--moltbot-${name} is redeclared for the light theme`).toBeDefined();
            const expected = NAV_TOKENS.light[name].replaceAll("--openclaw-", "--moltbot-");
            expect(normalizeValue(actual)).toBe(normalizeValue(expected));
        });
    }
});

describe("navigation key tokens: contrast at the worst stop", () => {
    for (const theme of ["dark", "light"]) {
        const tokens = expectedTokens(theme);
        const text1 = parseColor(tokens["text-1"]);
        const text2 = parseColor(tokens["text-2"]);
        const ring = parseColor(tokens["accent-ink"]);

        it(`${theme}: secondary text on every stop of the key face is at least ${NAV_CONTRAST.secondaryOnKeyFace[theme]}`, () => {
            for (const stop of gradientStops(NAV_TOKENS[theme]["nav-face"])) {
                expect(contrast(text2, parseColor(stop)), `text-2 on ${stop}`).toBeGreaterThanOrEqual(NAV_CONTRAST.secondaryOnKeyFace[theme]);
            }
        });

        it(`${theme}: primary text on every stop of the selected face is at least ${NAV_CONTRAST.primaryOnSelectedFace[theme]}`, () => {
            for (const stop of gradientStops(NAV_TOKENS[theme]["nav-face-selected"])) {
                expect(contrast(text1, parseColor(stop)), `text-1 on ${stop}`).toBeGreaterThanOrEqual(NAV_CONTRAST.primaryOnSelectedFace[theme]);
            }
        });

        it(`${theme}: the selected ring is at least 3:1 against every selected stop and against the track`, () => {
            for (const stop of gradientStops(NAV_TOKENS[theme]["nav-face-selected"])) {
                expect(contrast(ring, parseColor(stop)), `ring on ${stop}`).toBeGreaterThanOrEqual(NAV_CONTRAST.selectedRing);
            }
            expect(contrast(ring, parseColor(NAV_TOKENS[theme]["nav-track"]))).toBeGreaterThanOrEqual(NAV_CONTRAST.selectedRing);
        });
    }

    it("the dark selected face never gets lighter than its top stop of #52545d", () => {
        const [top] = gradientStops(NAV_TOKENS.dark["nav-face-selected"]);
        expect(top).toBe("#52545d");
        expect(contrast(parseColor(expectedTokens("dark")["accent-ink"]), parseColor(top))).toBeGreaterThanOrEqual(3);
    });
});
