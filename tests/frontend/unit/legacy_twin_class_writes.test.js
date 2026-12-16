import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Standing check for the legacy class pairing.
//
// Every mounted pane gets a `moltbot-*` twin next to each `openclaw-*` class (applyLegacyClassAliases), and
// openclaw.css imports the legacy sheet after the core sheet. A runtime class write that moves only the
// canonical token therefore leaves the previous state painted by the twin, or leaves the new state unpainted
// because the later legacy base rule wins. This test fails closed on any direct classList write of a canonical
// token that has a legacy rule when the same call does not also name the twin. Writes through
// setCanonicalClassWithLegacyTwin are not direct writes and always pass.

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "web");
const SKIPPED_SEGMENTS = new Set(["node_modules", "vendor"]);

// Documented exemptions: { file: "web/...", pattern: RegExp matching the call text, reason: "..." }.
// A stale entry (one that no longer matches any call) fails the test, so the list cannot rot.
const EXEMPTIONS = [];

const CLASS_LIST_CALL = /classList\s*\.\s*(add|remove|toggle|replace)\s*\(([^)]*)\)/g;
const STRING_LITERAL = /["'`]([^"'`]*)["'`]/g;

function legacyTokenSuffixes(legacySheetText) {
    const suffixes = new Set();
    for (const match of legacySheetText.matchAll(/\.moltbot-([A-Za-z0-9_-]+)/g)) {
        suffixes.add(match[1]);
    }
    return suffixes;
}

function scanClassListCalls(relativePath, sourceText, suffixes) {
    const calls = [];
    for (const match of sourceText.matchAll(CLASS_LIST_CALL)) {
        const literalTokens = [];
        for (const literal of match[2].matchAll(STRING_LITERAL)) {
            literalTokens.push(...literal[1].split(/\s+/).filter(Boolean));
        }
        const line = sourceText.slice(0, match.index).split("\n").length;
        const missingTwins = [];
        for (const token of literalTokens) {
            if (!token.startsWith("openclaw-")) continue;
            const suffix = token.slice("openclaw-".length);
            if (suffixes.has(suffix) && !literalTokens.includes(`moltbot-${suffix}`)) {
                missingTwins.push(token);
            }
        }
        calls.push({ file: relativePath, line, text: match[0].replace(/\s+/g, " "), missingTwins });
    }
    return calls;
}

function findUntwinnedWrites(sources, legacySheetText, exemptions = EXEMPTIONS) {
    const suffixes = legacyTokenSuffixes(legacySheetText);
    const calls = [];
    for (const [relativePath, text] of Object.entries(sources)) {
        calls.push(...scanClassListCalls(relativePath, text, suffixes));
    }
    const used = new Set();
    const violations = calls.filter((call) => {
        if (call.missingTwins.length === 0) return false;
        const index = exemptions.findIndex(
            (entry) => entry.file === call.file && entry.pattern.test(call.text),
        );
        if (index >= 0) {
            used.add(index);
            return false;
        }
        return true;
    });
    const staleExemptions = exemptions.filter((_, index) => !used.has(index));
    return { callCount: calls.length, violations, staleExemptions };
}

function importOrderIsCoreThenLegacy(cssText) {
    const core = cssText.indexOf("openclaw_core.css");
    const legacy = cssText.indexOf("openclaw_legacy_aliases.css");
    return core >= 0 && legacy >= 0 && core < legacy;
}

function collectWebSources(directory, relativeBase = "web") {
    const sources = {};
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        if (SKIPPED_SEGMENTS.has(entry.name)) continue;
        const absolute = path.join(directory, entry.name);
        const relative = `${relativeBase}/${entry.name}`;
        if (entry.isDirectory()) {
            Object.assign(sources, collectWebSources(absolute, relative));
        } else if (entry.name.endsWith(".js")) {
            sources[relative] = fs.readFileSync(absolute, "utf-8");
        }
    }
    return sources;
}

const LEGACY_SHEET = "a { color: red; } .moltbot-btn { x: 1 } .moltbot-btn-primary { x: 2 } .moltbot-card { x: 3 }";

describe("legacy twin class writes: the scanner", () => {
    it("derives the suffixes that have a legacy rule", () => {
        const suffixes = legacyTokenSuffixes(LEGACY_SHEET);
        expect([...suffixes].sort()).toEqual(["btn", "btn-primary", "card"]);
    });

    it("flags a direct write that leaves out the twin, with its line number", () => {
        const source = ["const a = 1;", "button.classList.add('openclaw-btn-primary');"].join("\n");
        const result = findUntwinnedWrites({ "web/x.js": source }, LEGACY_SHEET, []);
        expect(result.callCount).toBe(1);
        expect(result.violations).toHaveLength(1);
        expect(result.violations[0]).toMatchObject({ file: "web/x.js", line: 2, missingTwins: ["openclaw-btn-primary"] });
    });

    it("accepts a call that names the twin, in any argument position", () => {
        const source = [
            "a.classList.add('openclaw-btn-primary', 'moltbot-btn-primary');",
            "b.classList.remove(\"moltbot-btn-primary\", \"openclaw-btn-primary\");",
            "c.classList.toggle(`openclaw-card moltbot-card`, flag);",
        ].join("\n");
        const result = findUntwinnedWrites({ "web/x.js": source }, LEGACY_SHEET, []);
        expect(result.callCount).toBe(3);
        expect(result.violations).toEqual([]);
    });

    it("ignores tokens without a legacy rule, dynamic tokens and unrelated calls", () => {
        const source = [
            "a.classList.add('openclaw-no-legacy-rule');",
            "b.classList.add(dynamicToken);",
            "c.classList.add('open');",
            "d.classList.contains('openclaw-btn-primary');",
        ].join("\n");
        const result = findUntwinnedWrites({ "web/x.js": source }, LEGACY_SHEET, []);
        expect(result.violations).toEqual([]);
    });

    it("reads a call that spans several lines", () => {
        const source = "a.classList.add(\n  'openclaw-card',\n  'other'\n);";
        const result = findUntwinnedWrites({ "web/x.js": source }, LEGACY_SHEET, []);
        expect(result.violations).toHaveLength(1);
        expect(result.violations[0].missingTwins).toEqual(["openclaw-card"]);
    });

    it("honours a documented exemption and reports a stale one", () => {
        const source = "a.classList.add('openclaw-card');";
        const used = [{ file: "web/x.js", pattern: /openclaw-card/, reason: "fixture" }];
        const stale = [{ file: "web/x.js", pattern: /no-such-call/, reason: "fixture" }];
        expect(findUntwinnedWrites({ "web/x.js": source }, LEGACY_SHEET, used)).toMatchObject({
            violations: [],
            staleExemptions: [],
        });
        const result = findUntwinnedWrites({ "web/x.js": source }, LEGACY_SHEET, stale);
        expect(result.violations).toHaveLength(1);
        expect(result.staleExemptions).toHaveLength(1);
    });

    it("recognises the import order of the two sheets", () => {
        expect(
            importOrderIsCoreThenLegacy('@import "./styles/openclaw_core.css";\n@import "./styles/openclaw_legacy_aliases.css";'),
        ).toBe(true);
        expect(
            importOrderIsCoreThenLegacy('@import "./styles/openclaw_legacy_aliases.css";\n@import "./styles/openclaw_core.css";'),
        ).toBe(false);
        expect(importOrderIsCoreThenLegacy('@import "./styles/openclaw_core.css";')).toBe(false);
    });
});

describe("legacy twin class writes: the web tree", () => {
    const sources = collectWebSources(WEB_ROOT);
    const legacySheet = fs.readFileSync(path.join(WEB_ROOT, "styles", "openclaw_legacy_aliases.css"), "utf-8");

    it("scans a real tree (a broken scan must not pass)", () => {
        const result = findUntwinnedWrites(sources, legacySheet);
        expect(Object.keys(sources).length).toBeGreaterThan(20);
        expect(result.callCount).toBeGreaterThan(10);
        expect(legacyTokenSuffixes(legacySheet).size).toBeGreaterThan(20);
    });

    it("has no direct write of a canonical class that leaves out its legacy twin", () => {
        const { violations } = findUntwinnedWrites(sources, legacySheet);
        expect(violations.map((call) => `${call.file}:${call.line} ${call.text}`)).toEqual([]);
    });

    it("has no stale exemption", () => {
        expect(findUntwinnedWrites(sources, legacySheet).staleExemptions).toEqual([]);
    });

    it("keeps the core sheet imported before the legacy sheet", () => {
        const cssText = fs.readFileSync(path.join(WEB_ROOT, "openclaw.css"), "utf-8");
        expect(importOrderIsCoreThenLegacy(cssText)).toBe(true);
    });
});
