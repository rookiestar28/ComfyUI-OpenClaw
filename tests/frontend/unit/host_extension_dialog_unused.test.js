import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const WEB_ROOT = path.resolve(import.meta.dirname, "../../../web");

// OpenClaw must not depend on `extensionManager.dialog`. ComfyUI frontends still provide it, but its
// location has already moved once: a member of the workspace store up to v1.61.22, an assignment in
// App.vue from v1.62.2 on. Nothing in web/ reads it, and this scan keeps it that way.
//
// The scan is deliberately conservative: it also reports a string that spells the access, so reword such
// a string instead of widening the scan. It follows one alias hop (`const manager = app.extensionManager`)
// and no further; a longer chain is a review matter, not something a text scan can settle.

/** Removes line and block comments without touching comment-looking text inside strings. */
function stripComments(source) {
    let out = "";
    let index = 0;
    let quote = null;
    while (index < source.length) {
        const char = source[index];
        const next = source[index + 1];
        if (quote) {
            out += char;
            if (char === "\\") {
                out += next ?? "";
                index += 2;
                continue;
            }
            if (char === quote) quote = null;
            index += 1;
            continue;
        }
        if (char === '"' || char === "'" || char === "`") {
            quote = char;
            out += char;
            index += 1;
            continue;
        }
        if (char === "/" && next === "/") {
            while (index < source.length && source[index] !== "\n") index += 1;
            continue;
        }
        if (char === "/" && next === "*") {
            const end = source.indexOf("*/", index + 2);
            index = end === -1 ? source.length : end + 2;
            out += " ";
            continue;
        }
        out += char;
        index += 1;
    }
    return out;
}

const MEMBER_READ = /\bextensionManager\s*(?:\?\.|\.)\s*dialog\b/g;
const BRACKET_READ = /\bextensionManager\s*(?:\?\.)?\s*\[\s*(['"`])dialog\1\s*\]/g;
const DESTRUCTURED_READ = /\{[^{}]*\bdialog\b[^{}]*\}\s*=\s*[^;]*\bextensionManager\b/g;
const REFLECT_READ = /Reflect\.get\(\s*[^()]*\bextensionManager\b[^()]*,\s*(['"`])dialog\1/g;
// An alias is `const manager = <path>.extensionManager;` (the path ends there) or a renamed destructuring.
const ALIAS_DECLARATION = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:[\w$]+\s*(?:\?\.|\.)\s*)*extensionManager\s*(?=[;\n,)]|$)/g;
const ALIAS_RENAMED = /\{[^{}]*\bextensionManager\s*:\s*([A-Za-z_$][\w$]*)[^{}]*\}\s*=/g;

const escapeIdentifier = (name) => name.replace(/\$/g, "\\$");

/** Returns what reads `dialog` from the extension manager in `source`, as short descriptions. */
function findDialogReads(source) {
    const code = stripComments(source);
    const reads = [];
    const note = (kind, match) => reads.push(`${kind}: ${match[0].replace(/\s+/g, " ").trim()}`);

    for (const match of code.matchAll(MEMBER_READ)) note("member read", match);
    for (const match of code.matchAll(BRACKET_READ)) note("bracket read", match);
    for (const match of code.matchAll(DESTRUCTURED_READ)) note("destructured read", match);
    for (const match of code.matchAll(REFLECT_READ)) note("Reflect.get read", match);

    const aliases = new Set(
        [...code.matchAll(ALIAS_DECLARATION), ...code.matchAll(ALIAS_RENAMED)].map((match) => match[1]),
    );
    for (const alias of aliases) {
        const name = escapeIdentifier(alias);
        const member = new RegExp(String.raw`(?<![\w$.])${name}\s*(?:\?\.|\.)\s*dialog\b`, "g");
        const bracket = new RegExp(String.raw`(?<![\w$.])${name}\s*(?:\?\.)?\s*\[\s*(['"\`])dialog\1\s*\]`, "g");
        for (const match of code.matchAll(member)) note(`read through the alias ${alias}`, match);
        for (const match of code.matchAll(bracket)) note(`bracket read through the alias ${alias}`, match);
    }
    return reads;
}

function listWebScripts() {
    return readdirSync(WEB_ROOT, { recursive: true })
        .map((entry) => String(entry).split(path.sep).join("/"))
        .filter((entry) => entry.endsWith(".js") || entry.endsWith(".mjs"))
        .sort();
}

describe("OpenClaw does not read extensionManager.dialog", () => {
    describe("the scan detects every way of reading it (sensitivity)", () => {
        const violations = {
            "a dotted read": "app.extensionManager.dialog.confirm({});",
            "an optional-chained read": "app?.extensionManager?.dialog?.prompt();",
            "a bracket read": 'app.extensionManager["dialog"].confirm();',
            "a read split across lines": "app.extensionManager\n    .dialog\n    .confirm();",
            "a destructured read": "const { dialog } = app.extensionManager;",
            "a destructured read with other members": "const { toast, dialog, setting } = app.extensionManager;",
            "a Reflect.get read": 'Reflect.get(app.extensionManager, "dialog");',
            "a read through one alias": "const manager = app.extensionManager;\nmanager.dialog.confirm();",
            "a read through a renamed alias": "const { extensionManager: manager } = app;\nmanager?.dialog;",
            "a bracket read through an alias": "let em = app.extensionManager;\nem['dialog'];",
        };

        it.each(Object.entries(violations))("flags %s", (_name, source) => {
            expect(findDialogReads(source).length).toBeGreaterThan(0);
        });
    });

    describe("the scan leaves OpenClaw's own uses alone (specificity)", () => {
        const allowed = {
            "a DOM dialog element": 'const dialog = document.createElement("dialog");\ndialog.showModal();',
            "a dialog member of another object": "state.dialog.open = true;\nconst { dialog } = state;",
            "the sidebar tab registration": "app.extensionManager.sidebarTab.registerSidebarTab(definition);",
            "the legacy sidebar registration": "legacyRegister.call(app.extensionManager, definition);",
            "the active workflow": "const workflow = app?.extensionManager?.workflow?.activeWorkflow;",
            "a comment that names it": "// extensionManager.dialog is not used here\n/* app.extensionManager.dialog */\nconst ok = true;",
            "an alias used for other members": "const manager = app.extensionManager;\nmanager.toast.add({});",
            "a longer chain that only ends in dialog-like text": "app.extensionManager.workflow.dialogState = 1;",
        };

        it.each(Object.entries(allowed))("does not flag %s", (_name, source) => {
            expect(findDialogReads(source)).toEqual([]);
        });
    });

    describe("web/ (the shipped sources)", () => {
        const files = listWebScripts();

        it("scans a real tree, including the files that handle the extension manager", () => {
            expect(files.length).toBeGreaterThan(20);
            const mentioning = files.filter((file) => {
                const code = stripComments(readFileSync(path.join(WEB_ROOT, file), "utf8"));
                return code.includes("extensionManager");
            });
            expect(mentioning).toEqual(expect.arrayContaining(["openclaw_graph_host.js", "openclaw_sidebar_registration.js"]));
        });

        it("has no module that reads extensionManager.dialog", () => {
            const found = files.flatMap((file) =>
                findDialogReads(readFileSync(path.join(WEB_ROOT, file), "utf8")).map((read) => `${file}: ${read}`),
            );

            expect(found).toEqual([]);
        });
    });
});
