import { describe, expect, it } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

// Stylesheet half of the legacy alias pairing. The legacy sheet mirrors every core rule under the `moltbot-*`
// names; the sheets are loaded core first, legacy second, so a drifting mirror silently wins the cascade.
// The runtime class-write half is guarded by legacy_twin_class_writes.test.js.
//
// Rules checked:
//   1. every legacy rule has a core rule with the mirrored selector and the same media context, and the two
//      declaration lists are equal after the `moltbot-` -> `openclaw-` name mapping;
//   2. the two :root blocks are compared variable by variable under the same mapping; a legacy variable may
//      instead alias its core variable (`var(--openclaw-x, ...)`);
//   3. a core class without a legacy twin must be named in CORE_ONLY_CLASSES; a core class outside the set, a
//      legacy class without a core class, and a stale set entry all fail.

// Core classes that deliberately have no legacy twin (notification panel, PNG Info page, model controls).
// Adding a core class that is not in this set fails the test; extend the set only with a reason in the record.
const CORE_ONLY_CLASSES = [
    "model-controls",
    "notification-actions", "notification-badge", "notification-close", "notification-count", "notification-empty",
    "notification-error", "notification-footer", "notification-info", "notification-item", "notification-list",
    "notification-message", "notification-meta", "notification-panel", "notification-panel-header",
    "notification-panel-subtitle", "notification-panel-title", "notification-severity", "notification-source",
    "notification-success", "notification-time", "notification-toggle", "notification-warning",
    "pnginfo-card", "pnginfo-card-header", "pnginfo-dropzone", "pnginfo-dropzone-actions", "pnginfo-dropzone-copy",
    "pnginfo-dropzone-title", "pnginfo-grid", "pnginfo-grid-key", "pnginfo-grid-row", "pnginfo-grid-value", "pnginfo-head",
    "pnginfo-page", "pnginfo-pre", "pnginfo-pre-prompt", "pnginfo-preview-card", "pnginfo-preview-image", "pnginfo-prompts",
    "pnginfo-source-a1111", "pnginfo-source-badge", "pnginfo-source-comfyui", "pnginfo-source-unknown", "pnginfo-top",
];

const toCore = (text) => text.replace(/moltbot-/g, "openclaw-");

function declarationKey(rule) {
    return rule.declarations.map(([property, value]) => `${toCore(property)}: ${toCore(value)}`).sort().join(" | ");
}

export function compareSheets(coreText, legacyText, coreOnly = CORE_ONLY_CLASSES) {
    const coreRules = parseCssRules(coreText);
    const legacyRules = parseCssRules(legacyText);
    const problems = [];

    const coreByKey = new Map();
    for (const rule of coreRules) {
        const key = `${rule.media}||${rule.selector}`;
        if (!coreByKey.has(key)) coreByKey.set(key, []);
        coreByKey.get(key).push(declarationKey(rule));
    }

    for (const rule of legacyRules) {
        if (rule.selector === ":root") continue;
        const mirrored = `${rule.media}||${toCore(rule.selector)}`;
        const candidates = coreByKey.get(mirrored);
        if (!candidates) {
            problems.push(`legacy rule without a core rule: ${rule.media ? `${rule.media} ` : ""}${rule.selector}`);
        } else if (!candidates.includes(declarationKey(rule))) {
            problems.push(`declarations differ from the core rule: ${rule.media ? `${rule.media} ` : ""}${rule.selector}`);
        }
    }

    const variablesOf = (rules) => {
        const map = new Map();
        for (const rule of rules) {
            if (rule.selector !== ":root") continue;
            for (const [property, value] of rule.declarations) if (property.startsWith("--")) map.set(property, value);
        }
        return map;
    };
    const coreVariables = variablesOf(coreRules);
    const legacyVariables = variablesOf(legacyRules);
    for (const [name, value] of coreVariables) {
        if (!name.startsWith("--openclaw-")) continue;
        const legacyName = name.replace("--openclaw-", "--moltbot-");
        if (!legacyVariables.has(legacyName)) {
            problems.push(`core variable without a legacy variable: ${name}`);
            continue;
        }
        const legacyValue = legacyVariables.get(legacyName);
        const aliasesCore = new RegExp(`^var\\(${name}(?:,|\\))`).test(legacyValue);
        if (!aliasesCore && toCore(legacyValue) !== value) {
            problems.push(`variable values differ: ${name}: ${value} vs ${legacyName}: ${legacyValue}`);
        }
    }
    for (const name of legacyVariables.keys()) {
        if (name.startsWith("--moltbot-") && !coreVariables.has(name.replace("--moltbot-", "--openclaw-"))) {
            problems.push(`legacy variable without a core variable: ${name}`);
        }
    }

    const classesIn = (text, prefix) => {
        const names = new Set();
        const pattern = new RegExp(`\\.${prefix}-([A-Za-z0-9_-]+)`, "g");
        for (const rule of parseCssRules(text)) {
            for (const match of rule.selector.matchAll(pattern)) names.add(match[1]);
        }
        return names;
    };
    const coreClasses = classesIn(coreText, "openclaw");
    const legacyClasses = classesIn(legacyText, "moltbot");
    for (const name of legacyClasses) {
        if (!coreClasses.has(name)) problems.push(`legacy class without a core class: moltbot-${name}`);
    }
    for (const name of coreClasses) {
        if (!legacyClasses.has(name) && !coreOnly.includes(name)) {
            problems.push(`core class without a legacy twin and not in the named set: openclaw-${name}`);
        }
    }
    for (const name of coreOnly) {
        if (!coreClasses.has(name)) problems.push(`stale core-only entry (no core rule uses it): ${name}`);
        else if (legacyClasses.has(name)) problems.push(`stale core-only entry (a legacy twin exists now): ${name}`);
    }
    return problems;
}

describe("sidebar alias parity: the comparator", () => {
    const core = ".openclaw-a { color: red; } .openclaw-a:hover { color: blue; } @media (hover: hover) { .openclaw-b { x: 1; } } :root { --openclaw-k: 4px; --openclaw-j: 1px; }";
    const legacy = ".moltbot-a { color: red; } .moltbot-a:hover { color: blue; } @media (hover: hover) { .moltbot-b { x: 1; } } :root { --moltbot-k: 4px; --moltbot-j: var(--openclaw-j, 1px); }";

    it("passes a faithful mirror", () => {
        expect(compareSheets(core, legacy, [])).toEqual([]);
    });

    it("fails a differing declaration, a missing core rule and a different media context", () => {
        const drifted = legacy.replace("color: blue", "color: green").replace("@media (hover: hover) { .moltbot-b", "@media (hover: none) { .moltbot-b");
        const problems = compareSheets(core, drifted, []);
        expect(problems).toContain("declarations differ from the core rule: .moltbot-a:hover");
        expect(problems).toContain("legacy rule without a core rule: @media (hover: none) .moltbot-b");
    });

    it("fails variable drift in both directions", () => {
        const problems = compareSheets(core, legacy.replace("--moltbot-k: 4px", "--moltbot-k: 5px").replace("--moltbot-j", "--moltbot-q"), []);
        expect(problems).toContain("variable values differ: --openclaw-k: 4px vs --moltbot-k: 5px");
        expect(problems).toContain("core variable without a legacy variable: --openclaw-j");
        expect(problems).toContain("legacy variable without a core variable: --moltbot-q");
    });

    it("fails a core class outside the named set and a stale entry", () => {
        const extra = `${core} .openclaw-c { y: 2; }`;
        expect(compareSheets(extra, legacy, [])).toContain("core class without a legacy twin and not in the named set: openclaw-c");
        expect(compareSheets(extra, legacy, ["c"])).toEqual([]);
        expect(compareSheets(core, legacy, ["gone"])).toContain("stale core-only entry (no core rule uses it): gone");
        expect(compareSheets(core, legacy, ["a"])).toContain("stale core-only entry (a legacy twin exists now): a");
    });
});

describe("sidebar alias parity: the shipped sheets", () => {
    const coreText = readRepoFile("web/styles/openclaw_core.css");
    const legacyText = readRepoFile("web/styles/openclaw_legacy_aliases.css");

    it("parses real sheets (a broken scan must not pass)", () => {
        expect(parseCssRules(coreText).length).toBeGreaterThan(150);
        expect(parseCssRules(legacyText).length).toBeGreaterThan(120);
        expect(CORE_ONLY_CLASSES).toHaveLength(45);
    });

    it("keeps the legacy sheet a faithful mirror of the core sheet", () => {
        expect(compareSheets(coreText, legacyText)).toEqual([]);
    });
});
