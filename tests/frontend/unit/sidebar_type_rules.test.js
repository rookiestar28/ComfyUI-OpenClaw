import { describe, expect, it } from "vitest";

import {
    findStyleAssignments,
    listSheets,
    listSidebarScripts,
    parseCssRules,
    readRepoFile,
} from "./support/sidebar_css_scan.js";

// Type rules of the sidebar redesign: no text under 11 px and no `text-transform: uppercase`.
// Sizes are read from declared pixel values, from the `--openclaw-font-*` and `--moltbot-font-*` custom
// properties, from the font shorthand, and from relative sizes (em, rem, %) resolved against the sidebar's base
// size. A relative size nested inside another relative size compounds and cannot be resolved without layout; the
// browser measurement of every page covers that case. This guard only fails on what it can prove.

const MIN_FONT_PX = 11;
// The sidebar container sets `font-size: var(--openclaw-font-md)`; a test below keeps this constant equal to it.
const BASE_FONT_PX = 13;

function relativeSizeToPx(amount, unit) {
    const value = Number.parseFloat(amount);
    return unit === "%" ? (value / 100) * BASE_FONT_PX : value * BASE_FONT_PX;
}

function fontSizesOf(value, variables) {
    const sizes = [];
    for (const match of value.matchAll(/(\d+(?:\.\d+)?|\.\d+)px/g)) sizes.push(Number.parseFloat(match[1]));
    for (const match of value.matchAll(/(\d+(?:\.\d+)?|\.\d+)(rem|em|%)/g)) sizes.push(relativeSizeToPx(match[1], match[2]));
    for (const match of value.matchAll(/var\((--[a-z0-9-]+)/gi)) {
        const resolved = variables.get(match[1]);
        if (resolved && /^\d+(?:\.\d+)?px$/.test(resolved)) sizes.push(Number.parseFloat(resolved));
    }
    return sizes;
}

function declaredVariables(rules) {
    const variables = new Map();
    for (const rule of rules) {
        for (const [property, value] of rule.declarations) {
            if (property.startsWith("--")) variables.set(property, value);
        }
    }
    return variables;
}

function scanSheet(file, text) {
    const rules = parseCssRules(text);
    const variables = declaredVariables(rules);
    const problems = [];
    for (const rule of rules) {
        for (const [property, value] of rule.declarations) {
            if (property === "text-transform" && /uppercase/i.test(value)) {
                problems.push(`${file} ${rule.selector} text-transform: ${value}`);
            }
            if (property === "font-size") {
                for (const size of fontSizesOf(value, variables)) {
                    if (size < MIN_FONT_PX) problems.push(`${file} ${rule.selector} font-size: ${value}`);
                }
            }
            if (property === "font" && !property.startsWith("--")) {
                const first = value.match(/(?:^|\s)(\d+(?:\.\d+)?)px/);
                if (first && Number.parseFloat(first[1]) < MIN_FONT_PX) problems.push(`${file} ${rule.selector} font: ${value}`);
            }
        }
    }
    return problems;
}

function scanScript(file, text) {
    const problems = [];
    for (const assignment of findStyleAssignments(file, text)) {
        const where = `${file}:${assignment.line} ${assignment.kind}`;
        if (/text-transform\s*:\s*uppercase/i.test(assignment.text) || (assignment.kind === ".style.textTransform" && /uppercase/i.test(assignment.text))) {
            problems.push(`${where} uppercase`);
        }
        const sizeText = assignment.kind === ".style.fontSize" ? `font-size:${assignment.text.replace(/["'`]/g, "")}` : assignment.text;
        for (const match of sizeText.matchAll(/font-size\s*:\s*[^;"'`]*?(\d+(?:\.\d+)?|\.\d+)px/gi)) {
            if (Number.parseFloat(match[1]) < MIN_FONT_PX) problems.push(`${where} font-size ${match[1]}px`);
        }
        for (const match of sizeText.matchAll(/font-size\s*:\s*[^;"'`]*?(\d+(?:\.\d+)?|\.\d+)(rem|em|%)/gi)) {
            const px = relativeSizeToPx(match[1], match[2]);
            if (px < MIN_FONT_PX) problems.push(`${where} font-size ${match[1]}${match[2]} (${px.toFixed(2)}px)`);
        }
    }
    return problems;
}

describe("sidebar type rules: the scanners", () => {
    it("finds uppercase transforms and small font sizes in a stylesheet", () => {
        const css = [
            ":root { --openclaw-font-xs: 11px; --openclaw-font-tiny: 9px; }",
            ".a { text-transform: uppercase; font-size: 10px; }",
            ".b { font-size: var(--openclaw-font-tiny); }",
            ".c { font-size: var(--openclaw-font-xs); text-transform: none; }",
            ".d { font: 500 10px/14px sans-serif; }",
            "@media (min-width: 600px) { .e { font-size: 8px; } }",
            "@keyframes spin { from { font-size: 3px; } to { font-size: 4px; } }",
            ".f { font-size: 0.8em; } .g { font-size: 0.85em; } .h { font-size: 80%; } .i { font-size: .8rem; }",
        ].join("\n");
        expect(scanSheet("x.css", css)).toEqual([
            "x.css .a text-transform: uppercase",
            "x.css .a font-size: 10px",
            "x.css .b font-size: var(--openclaw-font-tiny)",
            "x.css .d font: 500 10px/14px sans-serif",
            "x.css .e font-size: 8px",
            "x.css .f font-size: 0.8em",
            "x.css .h font-size: 80%",
            "x.css .i font-size: .8rem",
        ]);
    });

    it("finds the same problems in script style assignments", () => {
        const js = [
            'a.style.fontSize = "10px";',
            'a.style.textTransform = "uppercase";',
            'a.style.cssText = "font-size: 9px; text-transform: uppercase";',
            "const h = `<span style=\"font-size:11px;color:var(--openclaw-text-1)\">ok</span>`;",
            "const g = `<span style=\"font-size: 10px\">small</span>`;",
            'more.style.fontSize = "0.8em";',
            'ok.style.fontSize = "0.9em";',
            "const k = `<div style=\"font-size:0.8em; opacity:0.8\">small</div>`;",
        ].join("\n");
        expect(scanScript("x.js", js)).toEqual([
            "x.js:1 .style.fontSize font-size 10px",
            "x.js:2 .style.textTransform uppercase",
            "x.js:3 .style.cssText uppercase",
            "x.js:3 .style.cssText font-size 9px",
            "x.js:6 .style.fontSize font-size 0.8em (10.40px)",
            "x.js:5 style attribute font-size 10px",
            "x.js:8 style attribute font-size 0.8em (10.40px)",
        ]);
    });
});

describe("sidebar type rules: the shipped sheets and scripts", () => {
    it("keeps the base size constant equal to the container's declared size", () => {
        const sheet = readRepoFile("web/styles/openclaw_core.css");
        const rules = parseCssRules(sheet);
        const variables = declaredVariables(rules);
        const container = rules.find((rule) => rule.selector.trim() === ".openclaw-sidebar-container");
        const declared = container.declarations.find(([property]) => property === "font-size");
        expect(declared, "the container declares its base size").toBeTruthy();
        const token = declared[1].match(/var\((--[a-z0-9-]+)\)/i);
        expect(token, "the base size comes from a token").toBeTruthy();
        expect(variables.get(token[1])).toBe(`${BASE_FONT_PX}px`);
    });

    it("parses a real stylesheet set (a broken scan must not pass)", () => {
        const total = listSheets().reduce((sum, file) => sum + parseCssRules(readRepoFile(file)).length, 0);
        expect(total).toBeGreaterThan(300);
    });

    it("declares no text-transform: uppercase and no font size under 11px in any sheet", () => {
        const problems = listSheets().flatMap((file) => scanSheet(file, readRepoFile(file)));
        expect(problems).toEqual([]);
    });

    it("writes no uppercase transform and no font size under 11px in sidebar scripts", () => {
        const problems = listSidebarScripts().flatMap((file) => scanScript(file, readRepoFile(file)));
        expect(problems).toEqual([]);
    });
});
