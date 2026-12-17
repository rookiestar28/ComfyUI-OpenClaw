import { describe, expect, it } from "vitest";

import {
    findStringLiterals,
    findStyleAssignments,
    lineOf,
    listSidebarScripts,
    literalColorsIn,
    readRepoFile,
} from "./support/sidebar_css_scan.js";

// Static guard for the sidebar theme work: no literal colour may be written into a style assignment in the
// sidebar JavaScript (web/*.js and web/tabs/*.js, admin console excluded) unless a reasoned allowlist entry names
// it. A colour that is written as a literal cannot follow the light and dark theme blocks, so each one must be a
// token or a class. A stale allowlist entry (one that no longer matches anything) fails, so the list cannot rot.
//
// ALLOWLIST entries: { file: "web/...", declaration: "border-top: 1px solid var(--x, #444)", reason: "why" }.
// An entry matches the file and the whole declaration text (whitespace collapsed), never a bare literal and never
// a line number: a second #444 in the same file written in another declaration is still a violation.
const HOST_MENU_REASON = "The legacy menu button lives in the host menu strip, outside the sidebar container where the tokens are defined; the literal is the fallback of a host variable.";
const ALLOWLIST = [
    { file: "web/openclaw.js", declaration: "color: var(--fg-color, #ccc)", reason: HOST_MENU_REASON },
    { file: "web/openclaw.js", declaration: "border-top: 1px solid var(--border-color, #444)", reason: HOST_MENU_REASON },
];

const kebab = (name) => name.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);
const collapse = (text) => text.replace(/\s+/g, " ").trim();

// The declarations an assignment writes, as "property: value" text.
function declarationsOf(assignment) {
    const bare = assignment.text.replace(/^[`"']|[`"']$/g, "");
    if (assignment.kind.startsWith(".style.") && assignment.kind !== ".style.cssText") {
        return [collapse(`${kebab(assignment.kind.slice(".style.".length))}: ${bare}`)];
    }
    return bare.split(";").map(collapse).filter(Boolean);
}

function collectViolations(sources, allowlist = ALLOWLIST) {
    const used = new Set();
    const violations = [];
    for (const [file, text] of Object.entries(sources)) {
        for (const assignment of findStyleAssignments(file, text)) {
            for (const declaration of declarationsOf(assignment)) {
                const literals = literalColorsIn(declaration);
                if (literals.length === 0) continue;
                const index = allowlist.findIndex((entry) => entry.file === file && collapse(entry.declaration) === declaration);
                if (index >= 0) {
                    used.add(index);
                    continue;
                }
                for (const literal of literals) violations.push(`${file}:${assignment.line} ${assignment.kind} ${literal}`);
            }
        }
    }
    const stale = allowlist.filter((_, index) => !used.has(index));
    return { violations, stale };
}

describe("sidebar static colours: the scanner", () => {
    it("finds literal colours in every style assignment form", () => {
        const source = [
            'badge.style.background = "#f59e0b";',
            "badge.style.color = variant === 'x' ? '#fff' : \"rgba(0,0,0,0.4)\";",
            'box.style.cssText = `',
            "  background: #1e1e2e; border: 1px solid #f59e0b;",
            "`;",
            "const html = `<span style=\"color:#aaa;\">${x}</span>`;",
            "const nested = `<div style=\"color:${ok ? \"var(--openclaw-text-1)\" : \"#ff6666\"}\">y</div>`;",
            "const single = \"<div style='opacity: 0.5; color: hsl(10, 20%, 30%)'>z</div>\";",
        ].join("\n");
        const { violations } = collectViolations({ "web/x.js": source }, []);
        expect(violations).toEqual([
            "web/x.js:1 .style.background #f59e0b",
            "web/x.js:2 .style.color #fff",
            "web/x.js:2 .style.color rgba(0,0,0,0.4)",
            "web/x.js:3 .style.cssText #1e1e2e",
            "web/x.js:3 .style.cssText #f59e0b",
            "web/x.js:6 style attribute #aaa",
            "web/x.js:7 style attribute #ff6666",
            "web/x.js:8 style attribute hsl(10, 20%, 30%)",
        ]);
    });

    it("ignores tokens, HTML entities and code outside a style assignment", () => {
        const source = [
            'a.style.color = "var(--openclaw-text-1)";',
            'a.style.borderLeft = "4px solid var(--openclaw-tone-error)";',
            "const text = value.replace(/'/g, \"&#039;\");",
            'const x = "#123456"; // not a style assignment',
        ].join("\n");
        expect(collectViolations({ "web/x.js": source }, []).violations).toEqual([]);
    });

    it("honours an allowlist entry by file and declaration text and reports a stale one", () => {
        const source = 'a.style.color = "#abc";';
        const allow = [{ file: "web/x.js", declaration: "color: #abc", reason: "fixture" }];
        const stale = [{ file: "web/x.js", declaration: "color: #def", reason: "fixture" }];
        expect(collectViolations({ "web/x.js": source }, allow)).toEqual({ violations: [], stale: [] });
        const result = collectViolations({ "web/x.js": source }, stale);
        expect(result.violations).toEqual(["web/x.js:1 .style.color #abc"]);
        expect(result.stale).toEqual(stale);
    });

    it("does not let an entry for one declaration cover the same literal in another", () => {
        const source = [
            "b.style.cssText = `",
            "  color: var(--fg-color, #ccc);",
            "  border-top: 1px solid var(--border-color, #444);",
            "`;",
            'c.style.borderTop = "1px solid #444";',
            'd.style.cssText = "color: #ccc";',
        ].join("\n");
        const allow = [
            { file: "web/x.js", declaration: "color: var(--fg-color, #ccc)", reason: "fixture" },
            { file: "web/x.js", declaration: "border-top: 1px solid var(--border-color, #444)", reason: "fixture" },
        ];
        const result = collectViolations({ "web/x.js": source, "web/y.js": source }, allow);
        expect(result.violations).toEqual([
            "web/x.js:5 .style.borderTop #444",
            "web/x.js:6 .style.cssText #ccc",
            "web/y.js:1 .style.cssText #ccc",
            "web/y.js:1 .style.cssText #444",
            "web/y.js:5 .style.borderTop #444",
            "web/y.js:6 .style.cssText #ccc",
        ]);
        expect(result.stale).toEqual([]);
    });
});

// WIDER SCAN: any colour literal inside any string or template
// literal of a sidebar script is a violation, because a literal that reaches a style through a variable
// (const tone = ok ? "#4caf50" : "#f44336"; el.style.color = tone;) is invisible to the assignment scan. The base
// tree fails this scan too. An allowlist entry (file plus declaration text) covers a literal
// only when the entry's declaration is one of the `;`-separated declarations of the string that holds it.
function collectLiteralViolations(sources, allowlist = ALLOWLIST) {
    const violations = [];
    const used = new Set();
    for (const [file, text] of Object.entries(sources)) {
        for (const literal of findStringLiterals(text)) {
            if (literalColorsIn(literal.text).length === 0) continue;
            const segments = literal.text.split(";").map(collapse).filter(Boolean);
            for (const segment of segments) {
                const colors = literalColorsIn(segment);
                if (colors.length === 0) continue;
                const index = allowlist.findIndex((entry) => entry.file === file && collapse(entry.declaration) === segment);
                if (index >= 0) {
                    used.add(index);
                    continue;
                }
                for (const color of colors) violations.push(`${file}:${lineOf(text, literal.index)} string ${color}`);
            }
        }
    }
    return { violations, used };
}

describe("sidebar static colours: the wider scan of every string and template literal", () => {
    it("finds a literal that reaches a style through a variable", () => {
        const source = [
            'const statusColor = report.ok ? "var(--success-color, #4caf50)" : "var(--error-color, #f44336)";',
            "summaryEl.style.color = statusColor;",
        ].join("\n");
        expect(collectLiteralViolations({ "web/x.js": source }, []).violations).toEqual([
            "web/x.js:1 string #4caf50",
            "web/x.js:1 string #f44336",
        ]);
        // The assignment scan alone misses it: this is the gap the wider scan closes.
        expect(collectViolations({ "web/x.js": source }, []).violations).toEqual([]);
    });

    it("finds literals in plain, template and nested template strings", () => {
        const source = [
            'const a = "#123456";',
            "const b = `<i style=\"color:#aaa\">${ok ? \"rgba(0,0,0,0.4)\" : x}</i> hsl(1, 2%, 3%)`;",
            "const c = 'rgb(1, 2, 3)';",
        ].join("\n");
        expect(collectLiteralViolations({ "web/x.js": source }, []).violations).toEqual([
            "web/x.js:1 string #123456",
            "web/x.js:2 string #aaa",
            "web/x.js:2 string rgba(0,0,0,0.4)",
            "web/x.js:2 string hsl(1, 2%, 3%)",
            "web/x.js:3 string rgb(1, 2, 3)",
        ]);
    });

    it("ignores comments, regular expressions, HTML entities and division", () => {
        const source = [
            "// a comment with #fff and rgb(1, 2, 3)",
            "/* block #abc */",
            "const text = value.replace(/'/g, \"&#039;\").replace(/#[0-9a-f]{3}/gi, \"\");",
            "const half = total / 2; const other = a / b; const s = 'ok';",
            'const url = "https://example.invalid/a//b";',
        ].join("\n");
        expect(collectLiteralViolations({ "web/x.js": source }, []).violations).toEqual([]);
    });

    it("honours an allowlist entry by file and declaration text and nothing wider", () => {
        const source = [
            "b.style.cssText = `",
            "  color: var(--fg-color, #ccc);",
            "  border-top: 1px solid var(--border-color, #444);",
            "`;",
            'c.style.borderTop = "1px solid #444";',
        ].join("\n");
        const allow = [
            { file: "web/x.js", declaration: "color: var(--fg-color, #ccc)", reason: "fixture" },
            { file: "web/x.js", declaration: "border-top: 1px solid var(--border-color, #444)", reason: "fixture" },
        ];
        expect(collectLiteralViolations({ "web/x.js": source, "web/y.js": source }, allow).violations).toEqual([
            "web/x.js:5 string #444",
            // A template literal reports the line where the literal starts, not the line of the declaration.
            "web/y.js:1 string #ccc",
            "web/y.js:1 string #444",
            "web/y.js:5 string #444",
        ]);
    });

    it("the base tree failed this scan (explorer_tab.js held two literals in a variable)", () => {
        const base = [
            "            const statusColor = report.ok ? \"var(--success-color, #4caf50)\" : \"var(--error-color, #f44336)\";",
        ].join("\n");
        expect(collectLiteralViolations({ "web/tabs/explorer_tab.js": base }).violations).toHaveLength(2);
    });
});

describe("sidebar static colours: the sidebar scripts", () => {
    const sources = Object.fromEntries(listSidebarScripts().map((file) => [file, readRepoFile(file)]));

    it("scans a real tree (a broken scan must not pass)", () => {
        expect(Object.keys(sources).length).toBeGreaterThan(30);
        const total = Object.entries(sources).reduce((sum, [file, text]) => sum + findStyleAssignments(file, text).length, 0);
        // A sanity floor only: a working scan finds many assignments, a broken one finds none. It is expected to fall
        // as inline styles move into the style sheets; the exact-count control below is what proves the scanner.
        expect(total).toBeGreaterThan(100);
        expect(Object.keys(sources).some((file) => file.includes("admin_console"))).toBe(false);
    });

    it("finds exactly the style assignments of a synthetic source and ignores its near-misses", () => {
        const source = [
            "el.style.display = 'none';",
            'el.style.cssText = "color: red";',
            'el.style.gap = wide ? "8px" : "4px";',
            "const a = `<div style=\"margin:0\">x</div>`;",
            "const b = \"<span style='gap:4px'>x</span>\";",
            // Near-misses: a comparison, a method call, a different property, a plain variable and a class name.
            'if (el.style.display == "none") { go(); }',
            'if (el.style.display === "block") { go(); }',
            'el.style.setProperty("gap", "4px");',
            "el.styleSheet = 1;",
            'const style = "x"; const cls = "style";',
        ].join("\n");
        const found = findStyleAssignments("synthetic.js", source);
        expect(found.map((item) => item.kind)).toEqual([".style.display", ".style.cssText", ".style.gap", "style attribute", "style attribute"]);
        expect(found).toHaveLength(5);
    });

    it("writes no literal colour into a style assignment beyond the reasoned allowlist", () => {
        expect(collectViolations(sources).violations).toEqual([]);
    });

    it("holds no colour literal in any string or template literal beyond the reasoned allowlist", () => {
        expect(collectLiteralViolations(sources).violations).toEqual([]);
    });

    it("has no stale allowlist entry", () => {
        expect(collectViolations(sources).stale).toEqual([]);
    });

    it("gives every allowlist entry a reason", () => {
        for (const entry of ALLOWLIST) {
            expect(typeof entry.reason).toBe("string");
            expect(entry.reason.length).toBeGreaterThan(10);
        }
    });
});

// HOST COLOUR VARIABLES: a sidebar script must not colour anything with a host theme variable (--primary-color,
// --input-background, --border-color, --bg-color, --fg-color, --comfy-*, --input-text and the like). The sidebar's
// own theme blocks decide its colours, so a host variable would follow the host instead of the sidebar's resolved
// theme, and it is simply absent in some hosts (the progress ring drew almost invisible there). Only the variables of
// the sidebar's own namespaces (--openclaw-*, --moltbot-*) are allowed. The two allowlisted declarations in
// web/openclaw.js stay: they colour the host menu button outside the sidebar container. The resolver's read of
// --comfy-menu-bg is a property name passed to getPropertyValue, not a var() use, so it is not matched.
function collectHostVariableViolations(sources, allowlist = ALLOWLIST) {
    const violations = [];
    for (const [file, text] of Object.entries(sources)) {
        for (const literal of findStringLiterals(text)) {
            for (const segment of literal.text.split(";").map(collapse).filter(Boolean)) {
                const names = [...segment.matchAll(/var\(\s*(--(?!openclaw-|moltbot-)[a-z0-9_-]+)/gi)].map((match) => match[1]);
                if (names.length === 0) continue;
                if (allowlist.some((entry) => entry.file === file && collapse(entry.declaration) === segment)) continue;
                for (const name of names) violations.push(`${file}:${lineOf(text, literal.index)} string var(${name})`);
            }
        }
    }
    return violations;
}

describe("sidebar static colours: host colour variables", () => {
    it("finds a host variable in an inline style, a style assignment and a template (negative control)", () => {
        const source = [
            'row.style.borderBottom = "1px solid var(--border-color)";',
            "const html = `<div style=\"border-color: var(--primary-color) transparent; background: var(--input-background)\"></div>`;",
            'ok.style.color = "var(--openclaw-text-1)"; legacy.style.color = "var(--moltbot-text-1, #fff)";',
        ].join("\n");
        expect(collectHostVariableViolations({ "web/tabs/x.js": source }, [])).toEqual([
            "web/tabs/x.js:1 string var(--border-color)",
            "web/tabs/x.js:2 string var(--primary-color)",
            "web/tabs/x.js:2 string var(--input-background)",
        ]);
    });

    it("honours an allowlist entry by file and declaration and nothing wider", () => {
        const source = 'a.style.cssText = "color: var(--fg-color, #ccc); background: var(--bg-color)";';
        const allow = [{ file: "web/x.js", declaration: "color: var(--fg-color, #ccc)", reason: "fixture" }];
        expect(collectHostVariableViolations({ "web/x.js": source, "web/y.js": source }, allow)).toEqual([
            "web/x.js:1 string var(--bg-color)",
            "web/y.js:1 string var(--fg-color)",
            "web/y.js:1 string var(--bg-color)",
        ]);
    });

    it("ignores a comment and a property name that is not a var() use", () => {
        const source = ['// uses var(--primary-color) in prose', 'const MENU = "--comfy-menu-bg"; style.getPropertyValue(MENU);'].join("\n");
        expect(collectHostVariableViolations({ "web/x.js": source }, [])).toEqual([]);
    });

    it("no sidebar script colours anything with a host variable beyond the two allowlisted declarations", () => {
        const sources = Object.fromEntries(listSidebarScripts().map((file) => [file, readRepoFile(file)]));
        expect(collectHostVariableViolations(sources)).toEqual([]);
    });
});
