// Read-only scanners shared by the sidebar style tests: a small CSS rule parser and a finder for style
// assignments in the sidebar JavaScript. Standard library only; nothing here touches the DOM.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
export const WEB_ROOT = path.join(REPO_ROOT, "web");

// Literal colours: hex (not an HTML entity such as &#039;), rgb(a) and hsl(a).
export const LITERAL_COLOR = /(?<!&)#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)/g;

export function readWebFile(relativePath) {
    return fs.readFileSync(path.join(WEB_ROOT, relativePath), "utf-8");
}

export function listSidebarScripts() {
    // Sidebar JavaScript: web/*.js and web/tabs/*.js, the admin console excluded.
    const found = [];
    for (const directory of ["", "tabs"]) {
        const absolute = path.join(WEB_ROOT, directory);
        for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
            if (!entry.isFile() || !entry.name.endsWith(".js")) continue;
            if (entry.name.startsWith("admin_console")) continue;
            found.push(directory ? `web/${directory}/${entry.name}` : `web/${entry.name}`);
        }
    }
    return found.sort();
}

export function listSheets() {
    return ["web/openclaw.css", "web/error_boundary.css", "web/styles/openclaw_core.css", "web/styles/openclaw_legacy_aliases.css"];
}

export function readRepoFile(relativePath) {
    return fs.readFileSync(path.join(REPO_ROOT, relativePath), "utf-8");
}

function splitDeclarations(body) {
    const declarations = [];
    let depth = 0;
    let quote = "";
    let current = "";
    for (const ch of body) {
        if (quote) {
            current += ch;
            if (ch === quote) quote = "";
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            current += ch;
            continue;
        }
        if (ch === "(") depth += 1;
        if (ch === ")") depth = Math.max(0, depth - 1);
        if (ch === ";" && depth === 0) {
            declarations.push(current);
            current = "";
            continue;
        }
        current += ch;
    }
    declarations.push(current);
    const result = [];
    for (const raw of declarations) {
        const text = raw.trim();
        if (!text) continue;
        const colon = text.indexOf(":");
        if (colon < 0) continue;
        result.push([text.slice(0, colon).trim().toLowerCase(), text.slice(colon + 1).trim().replace(/\s+/g, " ")]);
    }
    return result;
}

// Parses style rules (also inside @media and @supports) into { media, selector, declarations }.
// Keyframe steps are skipped. Comments are removed first.
export function parseCssRules(source) {
    const text = source.replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = [];
    const stack = [];
    let boundary = 0;
    let quote = "";
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (quote) {
            if (ch === quote) quote = "";
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            continue;
        }
        if (ch === "{") {
            const head = text.slice(boundary, i).trim().replace(/\s+/g, " ");
            const parent = stack[stack.length - 1];
            let kind = "rule";
            if (head.startsWith("@media") || head.startsWith("@supports")) kind = "container";
            else if (head.startsWith("@")) kind = "skip";
            else if (parent && (parent.kind === "skip" || parent.kind === "rule")) kind = "skip";
            stack.push({ kind, head, bodyStart: i + 1 });
            boundary = i + 1;
        } else if (ch === "}") {
            const top = stack.pop();
            if (top && top.kind === "rule") {
                const media = stack.filter((entry) => entry.kind === "container").map((entry) => entry.head).join(" and ");
                rules.push({
                    media,
                    selector: top.head,
                    declarations: splitDeclarations(text.slice(top.bodyStart, i)),
                });
            }
            boundary = i + 1;
        } else if (ch === ";") {
            const top = stack[stack.length - 1];
            if (!top || top.kind === "container") boundary = i + 1;
        }
    }
    return rules;
}

export function lineOf(text, index) {
    let line = 1;
    for (let i = 0; i < index; i += 1) if (text.charCodeAt(i) === 10) line += 1;
    return line;
}

// Reads a quoted style attribute value starting right after `style=` + quote, skipping `${ ... }` blocks.
function readQuoted(text, start, quote) {
    let i = start;
    let depth = 0;
    while (i < text.length) {
        const ch = text[i];
        if (depth === 0 && ch === quote) return { value: text.slice(start, i), end: i + 1 };
        if (ch === "$" && text[i + 1] === "{") {
            depth += 1;
            i += 2;
            continue;
        }
        if (depth > 0 && ch === "{") depth += 1;
        if (depth > 0 && ch === "}") depth -= 1;
        i += 1;
    }
    return { value: text.slice(start), end: text.length };
}

// Finds the style assignments of one script: `.style.<prop> = ...;`, `.style.cssText = ...;` and
// `style="..."` / `style='...'` attributes inside markup strings. Each result carries the assigned text.
export function findStyleAssignments(relativePath, source) {
    const found = [];
    for (const match of source.matchAll(/\.style\.([A-Za-z]+)\s*=(?!=)/g)) {
        const start = match.index + match[0].length;
        let i = start;
        let depth = 0;
        let quote = "";
        for (; i < source.length; i += 1) {
            const ch = source[i];
            if (quote) {
                if (ch === "\\") i += 1;
                else if (ch === quote) quote = "";
                continue;
            }
            if (ch === '"' || ch === "'" || ch === "`") {
                quote = ch;
                continue;
            }
            if (ch === "(" || ch === "[" || ch === "{") depth += 1;
            if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
            if (ch === ";" && depth <= 0) break;
        }
        found.push({ file: relativePath, line: lineOf(source, match.index), kind: `.style.${match[1]}`, text: source.slice(start, i).trim() });
    }
    for (const match of source.matchAll(/style=(["'])/g)) {
        const start = match.index + match[0].length;
        const { value } = readQuoted(source, start, match[1]);
        found.push({ file: relativePath, line: lineOf(source, match.index), kind: "style attribute", text: value });
    }
    return found;
}

export function literalColorsIn(text) {
    return [...text.matchAll(LITERAL_COLOR)].map((match) => match[0]);
}

// Finds every string and template literal in a script, with comments and regular expression literals skipped:
// `{ index, text }` for each literal, where a template literal contributes the text between its `${ ... }`
// expressions (code inside an expression is scanned on its own, so a string nested there is reported too).
export function findStringLiterals(source) {
    const results = [];
    const length = source.length;
    // A slash starts a regular expression, not a division, after one of these characters (or at the start).
    const regexAfter = new Set(["", "(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^"]);

    function readQuoted(start, quote) {
        let i = start + 1;
        while (i < length && source[i] !== quote) {
            if (source[i] === "\\") i += 1;
            else if (source[i] === "\n") break;
            i += 1;
        }
        results.push({ index: start, text: source.slice(start + 1, i) });
        return i + 1;
    }

    function readTemplate(start) {
        let i = start + 1;
        let chunkStart = i;
        while (i < length) {
            const ch = source[i];
            if (ch === "\\") {
                i += 2;
            } else if (ch === "`") {
                results.push({ index: chunkStart, text: source.slice(chunkStart, i) });
                return i + 1;
            } else if (ch === "$" && source[i + 1] === "{") {
                results.push({ index: chunkStart, text: source.slice(chunkStart, i) });
                i = readCode(i + 2, true);
                chunkStart = i;
            } else {
                i += 1;
            }
        }
        results.push({ index: chunkStart, text: source.slice(chunkStart) });
        return length;
    }

    function skipRegex(start) {
        let i = start + 1;
        let inClass = false;
        while (i < length && source[i] !== "\n") {
            const ch = source[i];
            if (ch === "\\") i += 1;
            else if (ch === "[") inClass = true;
            else if (ch === "]") inClass = false;
            else if (ch === "/" && !inClass) return i + 1;
            i += 1;
        }
        return i;
    }

    function readCode(start, inExpression) {
        let i = start;
        let depth = 0;
        let previous = "";
        while (i < length) {
            const ch = source[i];
            const next = source[i + 1];
            if (ch === "/" && next === "/") {
                while (i < length && source[i] !== "\n") i += 1;
            } else if (ch === "/" && next === "*") {
                const end = source.indexOf("*/", i + 2);
                i = end < 0 ? length : end + 2;
            } else if (ch === '"' || ch === "'") {
                i = readQuoted(i, ch);
                previous = ch;
            } else if (ch === "`") {
                i = readTemplate(i);
                previous = ch;
            } else if (ch === "/" && regexAfter.has(previous)) {
                i = skipRegex(i);
                previous = "/";
            } else {
                if (ch === "{") depth += 1;
                if (ch === "}") {
                    if (inExpression && depth === 0) return i + 1;
                    depth -= 1;
                }
                if (!/\s/.test(ch)) previous = ch;
                i += 1;
            }
        }
        return i;
    }

    readCode(0, false);
    return results;
}
