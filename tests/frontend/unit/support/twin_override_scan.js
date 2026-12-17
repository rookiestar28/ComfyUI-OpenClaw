// Static scan for the legacy-twin override trap. Standard library only; nothing here touches the DOM.
//
// Every mounted pane carries both spellings of each class (`openclaw-x` and `moltbot-x`), and the legacy sheet is
// loaded after the core sheet. A class that has no legacy twin rule (a core-only class, see sidebar_alias_parity) is
// styled by a core rule only. When the same element also carries a twinned class, the legacy rule of that class can set
// the same property with the same specificity, and the later sheet wins: the core-only rule is silently overridden.
// This scan finds those pairs from the markup in the scripts and the two sheets.
//
// Limits (stated so a reader does not over-trust a pass): the markup is read from `class="..."` attributes and
// `className = "..."` assignments in string literals; rules whose subject has a pseudo-class or an attribute selector are
// skipped (they are state rules); an ancestor part of a selector is assumed to match when its classes occur in the markup
// of the same file.
import { findStringLiterals, listSidebarScripts, parseCssRules, readRepoFile } from "./sidebar_css_scan.js";

const CORE_SHEET = "web/styles/openclaw_core.css";
const LEGACY_SHEET = "web/styles/openclaw_legacy_aliases.css";

function splitSelectorList(selector) {
    const parts = [];
    let depth = 0;
    let current = "";
    for (const ch of selector) {
        if (ch === "(") depth += 1;
        if (ch === ")") depth -= 1;
        if (ch === "," && depth === 0) {
            parts.push(current.trim());
            current = "";
        } else {
            current += ch;
        }
    }
    if (current.trim()) parts.push(current.trim());
    return parts;
}

// Splits one complex selector into its compounds (descendant, child and sibling combinators are all treated as a break).
function compoundsOf(selector) {
    return selector.split(/\s*[>+~]\s*|\s+/).filter(Boolean);
}

function specificityOf(selector) {
    const ids = (selector.match(/#[\w-]+/g) || []).length;
    const classes = (selector.match(/\.[\w-]+/g) || []).length + (selector.match(/\[[^\]]*\]/g) || []).length;
    const pseudoClasses = (selector.replace(/::[\w-]+/g, "").match(/:(?!:)[\w-]+(\([^)]*\))?/g) || []).length;
    const tags = (selector.replace(/\[[^\]]*\]|[.#:][\w-]+(\([^)]*\))?/g, " ").match(/(^|\s|[>+~])[a-zA-Z][\w-]*/g) || []).length;
    return ids * 100 + (classes + pseudoClasses) * 10 + tags;
}

// One entry per simple selector of a rule: its subject classes, specificity and declarations.
function indexRules(rules, prefix) {
    const entries = [];
    for (const rule of rules) {
        if (rule.selector === ":root" || rule.selector.startsWith("@")) continue;
        for (const selector of splitSelectorList(rule.selector)) {
            const compounds = compoundsOf(selector);
            const subject = compounds[compounds.length - 1] || "";
            if (/[:[]/.test(subject) || /#[\w-]/.test(subject)) continue;
            const classes = (subject.match(/\.[\w-]+/g) || []).map((token) => token.slice(1));
            if (classes.length === 0 || !classes.every((token) => token.startsWith(`${prefix}-`))) continue;
            entries.push({
                media: rule.media,
                selector,
                classes,
                specificity: specificityOf(selector),
                ancestorClasses: compounds.slice(0, -1).flatMap((compound) => (compound.match(/\.[\w-]+/g) || []).map((token) => token.slice(1))),
                declarations: rule.declarations,
            });
        }
    }
    return entries;
}

export function coreOnlyClasses(coreText = readRepoFile(CORE_SHEET), legacyText = readRepoFile(LEGACY_SHEET)) {
    const core = new Set((coreText.replace(/\/\*[\s\S]*?\*\//g, "").match(/\.openclaw-[\w-]+/g) || []).map((token) => token.slice(10)));
    const legacy = new Set((legacyText.replace(/\/\*[\s\S]*?\*\//g, "").match(/\.moltbot-[\w-]+/g) || []).map((token) => token.slice(9)));
    return [...core].filter((name) => !legacy.has(name)).sort();
}

// Elements written as markup or as a class assignment: { file, tokens } with only the `openclaw-*` tokens.
export function markupElements() {
    const found = [];
    for (const file of listSidebarScripts()) {
        const source = readRepoFile(file);
        const lists = [];
        for (const literal of findStringLiterals(source)) {
            for (const match of literal.text.matchAll(/class\s*=\s*"([^"]*)"/g)) lists.push(match[1]);
        }
        for (const match of source.matchAll(/className\s*=\s*(["'])([^"'$]*)\1/g)) lists.push(match[2]);
        for (const list of lists) {
            const tokens = [...new Set(list.split(/\s+/).filter((token) => token.startsWith("openclaw-")).map((token) => token.slice(9)))];
            if (tokens.length > 0) found.push({ file, tokens });
        }
    }
    return found;
}

const normalize = (value) => value.replace(/moltbot-/g, "openclaw-").replace(/\s+/g, " ").trim();

// An ancestor part of a legacy selector can apply only when its classes occur somewhere in the markup of the same file.
function ancestorsFeasible(entry, prefix, fileClasses) {
    return entry.ancestorClasses.every((token) => fileClasses.has(token.slice(prefix.length + 1)));
}

// Returns every property that a core-only rule and a legacy twin rule both set on one element, with who wins.
// The core side is the core-only rule that wins the cascade for that property on that element (highest specificity,
// later rule on a tie), so a doubled selector that already outranks the twin removes the pair from the unsafe set.
// `legacyWins` is true when the legacy rule ties or outranks it (the legacy sheet loads second); `differs` is false when
// both write the same value after the name mapping.
export function scanTwinOverrides({ coreText, legacyText, elements } = {}) {
    const coreSource = coreText ?? readRepoFile(CORE_SHEET);
    const legacySource = legacyText ?? readRepoFile(LEGACY_SHEET);
    const coreOnly = new Set(coreOnlyClasses(coreSource, legacySource));
    const coreEntries = indexRules(parseCssRules(coreSource), "openclaw");
    const legacyEntries = indexRules(parseCssRules(legacySource), "moltbot");
    const markup = elements ?? markupElements();
    const classesByFile = new Map();
    for (const element of markup) {
        if (!classesByFile.has(element.file)) classesByFile.set(element.file, new Set());
        for (const token of element.tokens) classesByFile.get(element.file).add(token);
    }
    const hits = new Map();
    for (const element of markup) {
        if (!element.tokens.some((token) => coreOnly.has(token))) continue;
        const present = new Set(element.tokens);
        const fileClasses = classesByFile.get(element.file);
        const bestCore = new Map();
        coreEntries.forEach((core, order) => {
            const names = core.classes.map((token) => token.slice(9));
            if (!names.some((name) => coreOnly.has(name)) || !names.every((name) => present.has(name))) return;
            if (!ancestorsFeasible(core, "openclaw", fileClasses)) return;
            for (const [property, value] of core.declarations) {
                const key = `${core.media}|${property}`;
                const current = bestCore.get(key);
                if (!current || core.specificity >= current.core.specificity) bestCore.set(key, { core, value, order });
            }
        });
        for (const [key, { core, value }] of bestCore) {
            const property = key.slice(key.indexOf("|") + 1);
            for (const legacy of legacyEntries) {
                if (legacy.media !== core.media) continue;
                if (!legacy.classes.every((token) => present.has(token.slice(8)))) continue;
                if (!ancestorsFeasible(legacy, "moltbot", fileClasses)) continue;
                const other = legacy.declarations.find(([name]) => name === property);
                if (!other) continue;
                const hitKey = [element.file, [...present].sort().join(" "), core.selector, legacy.selector, property, core.media].join("|");
                hits.set(hitKey, {
                    file: element.file,
                    element: [...present].sort().join(" "),
                    property,
                    media: core.media,
                    core: { selector: core.selector, value, specificity: core.specificity },
                    legacy: { selector: legacy.selector, value: other[1], specificity: legacy.specificity },
                    legacyWins: legacy.specificity >= core.specificity,
                    differs: normalize(other[1]) !== normalize(value),
                });
            }
        }
    }
    return [...hits.values()].sort((a, b) => `${a.file}${a.element}${a.property}`.localeCompare(`${b.file}${b.element}${b.property}`));
}

// The unsafe set: the legacy rule wins and writes a different value than the core-only rule.
export function unsafeTwinOverrides(options) {
    return scanTwinOverrides(options).filter((hit) => hit.legacyWins && hit.differs);
}
