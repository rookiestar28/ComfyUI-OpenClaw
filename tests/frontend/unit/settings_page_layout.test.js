import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createCollapsibleSection, createFormRow, createRowGroup } from "../../../web/tabs/settings_tab_dom.js";
import { renderSettingsLlm } from "../../../web/tabs/settings_tab_llm.js";
import { renderSettingsLogs } from "../../../web/tabs/settings_tab_logs.js";
import { renderSettingsSecrets } from "../../../web/tabs/settings_tab_secrets.js";
import { renderSettingsStatus } from "../../../web/tabs/settings_tab_status.js";
import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

// Board 05, Settings as grouped lists: every section is a card; inside it the rows sit in one group on surface 2, the
// label on the left and a 280 px control column on the right; read-only values are right-aligned text or chips; the
// button pairs share a row equally and the danger button is alone at the right; the key store and the logs are
// disclosures whose content, description included, is hidden while they are collapsed.

const SHEETS = [
    { name: "core", prefix: "openclaw", rules: parseCssRules(readRepoFile("web/styles/openclaw_core.css")) },
    { name: "legacy", prefix: "moltbot", rules: parseCssRules(readRepoFile("web/styles/openclaw_legacy_aliases.css")) },
];

function declarationsOf(rules, selector, media = "") {
    const found = rules.filter((rule) => rule.selector === selector && rule.media === media);
    expect(found.length, `rule ${selector}`).toBeGreaterThan(0);
    const merged = new Map();
    for (const rule of found) for (const [property, value] of rule.declarations) merged.set(property, value);
    return merged;
}

const session = { getAdminToken: () => "", setAdminToken() {} };
const CONFIG = {
    ok: true,
    data: {
        config: { provider: "ollama", model: "llama3.1:8b", base_url: "http://127.0.0.1:11434/v1", timeout_sec: 120, max_retries: 3 },
        sources: { max_retries: "env" },
        providers: [
            { id: "ollama", label: "Ollama (local)", requires_key: false },
            { id: "openai", label: "OpenAI", requires_key: true },
        ],
        apply: {},
        schema: {},
    },
};
const HEALTH = {
    ok: true,
    data: { pack: { version: "1.3.6", base_path: "/openclaw" }, config: { llm_key_configured: true, llm_key_required: true }, uptime_sec: 3612 },
};

function scrollArea() {
    const scroll = document.createElement("div");
    document.body.appendChild(scroll);
    return scroll;
}

const classes = (element) => Array.from(element.classList);
const texts = (nodes) => Array.from(nodes).map((node) => node.textContent.trim());

let originalHash;
beforeEach(() => {
    originalHash = window.location.hash;
    window.location.hash = "";
    document.body.replaceChildren();
});
afterEach(() => {
    window.location.hash = originalHash;
});

describe("settings builders", () => {
    it("a row group is one block that the rows are appended to, with legacy twins", () => {
        const group = createRowGroup();
        expect(group.tagName).toBe("DIV");
        expect(classes(group)).toEqual(expect.arrayContaining(["openclaw-row-group", "moltbot-row-group"]));
    });

    it("a form row puts the label first and the help button next to it, without inline layout", () => {
        const help = document.createElement("button");
        help.className = "openclaw-help-btn";
        const row = createFormRow("Admin Token", false, help);
        const head = row.firstElementChild;
        expect(classes(head)).toEqual(expect.arrayContaining(["openclaw-form-row-head", "moltbot-form-row-head"]));
        expect(head.getAttribute("style")).toBeNull();
        expect(head.firstElementChild.tagName).toBe("LABEL");
        expect(head.lastElementChild).toBe(help);
    });

    it("a collapsed disclosure hides its description with the rest of its content", () => {
        const { container, content } = createCollapsibleSection("UI Key Store (Advanced)", "Server-side storage.", false);
        const note = container.querySelector(".openclaw-note");
        expect(note).not.toBeNull();
        expect(content.contains(note)).toBe(true);
        expect(content.firstElementChild).toBe(note);
        expect(content.style.display).toBe("none");
    });

    it("a disclosure can be built without a help button and without a description", () => {
        const { container, content } = createCollapsibleSection("Recent Logs", "", false, { help: false });
        expect(container.querySelector(".openclaw-help-btn")).toBeNull();
        expect(container.querySelector(".openclaw-note")).toBeNull();
        expect(container.querySelector("button.openclaw-collapsible-header").getAttribute("aria-expanded")).toBe("false");
        expect(content.style.display).toBe("none");
    });
});

describe("Settings sections", () => {
    it("System Health lists Uptime and API Key as read-only rows in one group, the key state as a chip", () => {
        const scroll = scrollArea();
        return renderSettingsStatus({ scroll, healthRes: HEALTH, logRes: { ok: true }, configRes: { ok: true }, capabilities: { a: true }, api: { fetch: async () => ({ ok: false }) } }).then(() => {
            const group = scroll.querySelector(".openclaw-row-group");
            expect(group).not.toBeNull();
            const rows = group.querySelectorAll(":scope > .openclaw-kv-row");
            expect(texts(rows.item(0).children)).toEqual(["Uptime", "3612s"]);
            expect(texts(rows.item(1).children)).toEqual(["API Key", "Configured"]);
            expect(classes(rows.item(1).lastElementChild)).toEqual(expect.arrayContaining(["openclaw-kv-val", "ok"]));
        });
    });

    it("LLM Settings keeps its six rows in one group; the token and Clear share the control column", () => {
        const scroll = scrollArea();
        renderSettingsLlm({ scroll, configRes: CONFIG, api: {}, session, getAdminErrorMessage: () => "", isCurrent: () => true });
        const group = scroll.querySelector(".openclaw-row-group");
        const rows = group.querySelectorAll(":scope > .openclaw-form-row");
        expect(texts(Array.from(rows).map((row) => row.querySelector("label")))).toEqual([
            "Provider", "Model", "Base URL", "Timeout (sec)", "Max Retries", "Admin Token",
        ]);
        const tokenRow = rows.item(5);
        const pair = tokenRow.querySelector(".openclaw-control-pair");
        expect(pair).not.toBeNull();
        expect(pair.firstElementChild.type).toBe("password");
        expect(pair.lastElementChild.textContent).toBe("Clear");
        expect(classes(pair)).toEqual(expect.arrayContaining(["moltbot-control-pair"]));
        // The help button is next to the label, not a column of its own.
        expect(tokenRow.firstElementChild.querySelector(".openclaw-help-btn")).not.toBeNull();
    });

    it("Test Connection and Save are one equal pair, in that order", () => {
        const scroll = scrollArea();
        renderSettingsLlm({ scroll, configRes: CONFIG, api: {}, session, getAdminErrorMessage: () => "", isCurrent: () => true });
        const pair = scroll.querySelector(".openclaw-btn-pair");
        expect(pair).not.toBeNull();
        expect(classes(pair)).toEqual(expect.arrayContaining(["openclaw-btn-row", "moltbot-btn-pair"]));
        expect(texts(pair.querySelectorAll("button"))).toEqual(["Test Connection", "Save"]);
    });

    it("the key store hides its description while collapsed; its pair and the lone danger button keep the order", () => {
        const scroll = scrollArea();
        renderSettingsSecrets({ scroll, configRes: CONFIG, api: {}, session, container: scroll, isCurrent: () => true });
        const section = scroll.querySelector(".openclaw-collapsible-section");
        const content = section.querySelector(".openclaw-collapsible-content");
        expect(content.style.display).toBe("none");
        expect(content.contains(section.querySelector(".openclaw-note"))).toBe(true);
        const pair = content.querySelector(".openclaw-btn-pair");
        expect(texts(pair.querySelectorAll("button"))).toEqual(["Check Status", "Save Key", "Clear Stored Key"]);
        expect(pair.lastElementChild.classList.contains("openclaw-btn-danger")).toBe(true);
        const keyRow = Array.from(content.querySelectorAll(".openclaw-form-row")).find((row) => row.querySelector("label").textContent.trim() === "API Key");
        expect(keyRow.querySelector(".openclaw-control-pair > button").textContent).toBe("Clear");
        expect(content.querySelector(".openclaw-row-group")).not.toBeNull();
    });

    it("Recent Logs is a collapsed disclosure holding the log viewer", () => {
        const scroll = scrollArea();
        renderSettingsLogs({ scroll, logRes: { ok: true, data: { content: ["one", "two"] } }, schedule: () => {} });
        const section = scroll.querySelector(".openclaw-collapsible-section");
        expect(section.textContent).toContain("Recent Logs");
        const header = section.querySelector("button.openclaw-collapsible-header");
        expect(header.getAttribute("aria-expanded")).toBe("false");
        expect(section.querySelector(".openclaw-help-btn")).toBeNull();
        const content = section.querySelector(".openclaw-collapsible-content");
        expect(content.style.display).toBe("none");
        expect(content.querySelector(".openclaw-log-viewer").textContent).toBe("one\ntwo");
    });

    it("the logs deep link expands the logs through the same state function", () => {
        window.location.hash = "#settings/logs";
        const scroll = scrollArea();
        const queue = [];
        scroll.scrollIntoView = () => {};
        renderSettingsLogs({ scroll, logRes: { ok: true, data: { content: ["x"] } }, schedule: (fn) => { queue.push(fn); } });
        const section = scroll.querySelector(".openclaw-collapsible-section");
        section.scrollIntoView = () => {};
        queue[0]();
        expect(section.querySelector(".openclaw-collapsible-content").style.display).toBe("block");
        expect(section.querySelector("button.openclaw-collapsible-header").getAttribute("aria-expanded")).toBe("true");
    });
});

for (const { name, prefix, rules } of SHEETS) {
    describe(`Settings grouped-list rules (${name} sheet)`, () => {
        const token = (suffix) => `var(--${prefix}-${suffix})`;

        it("a section is a card: surface 1, radius 12, 16 px padding, no border", () => {
            const section = declarationsOf(rules, `.${prefix}-section`);
            expect(section.get("background")).toBe(token("surface-1"));
            expect(section.get("border")).toBe("0");
            expect(section.get("border-radius")).toBe("12px");
            expect(section.get("padding")).toBe(token("space-lg"));
        });

        it("a row group is one block on surface 2 with radius 10 and faint separators between the rows", () => {
            const group = declarationsOf(rules, `.${prefix}-row-group`);
            expect(group.get("background")).toBe(token("surface-2"));
            expect(group.get("border-radius")).toBe("10px");
            expect(group.get("overflow")).toBe("hidden");
            expect(declarationsOf(rules, `.${prefix}-row-group > * + *`).get("border-top")).toBe(`1px solid ${token("line")}`);
        });

        it("a form row is at least 44 px with the label left and a 280 px control column on the right", () => {
            const row = declarationsOf(rules, `.${prefix}-form-row`);
            expect(row.get("display")).toBe("grid");
            expect(row.get("grid-template-columns")).toBe("minmax(96px, 1fr) minmax(0, 280px)");
            expect(row.get("align-items")).toBe("center");
            expect(row.get("column-gap")).toBe("12px");
            expect(row.get("min-height")).toBe("44px");
            expect(row.get("box-sizing")).toBe("border-box");
            expect(row.get("padding")).toBe("6px 12px");
            expect(declarationsOf(rules, `.${prefix}-form-row > :not(.${prefix}-form-row-head)`).get("grid-column")).toBe("2");
            const head = declarationsOf(rules, `.${prefix}-form-row-head`);
            expect(head.get("grid-column")).toBe("1");
            expect(head.get("display")).toBe("flex");
            expect(head.get("align-items")).toBe("center");
            expect(head.get("gap")).toBe("8px");
        });

        it("the row label reads in the primary ink at weight 500 (board 05 row: 12/16/500)", () => {
            const label = declarationsOf(rules, `.${prefix}-form-row .${prefix}-label`);
            expect(label.get("color")).toBe(token("text-1"));
            expect(label.get("font-weight")).toBe("500");
        });

        it("a read-only row is 44 px with a primary key and a secondary value at the right", () => {
            const row = declarationsOf(rules, `.${prefix}-row-group > .${prefix}-kv-row`);
            expect(row.get("min-height")).toBe("44px");
            expect(row.get("align-items")).toBe("center");
            expect(row.get("padding")).toBe("0 12px");
            expect(row.get("box-sizing")).toBe("border-box");
            const key = declarationsOf(rules, `.${prefix}-row-group .${prefix}-kv-key`);
            expect(key.get("color")).toBe(token("text-1"));
            expect(key.get("font-weight")).toBe("500");
            expect(declarationsOf(rules, `.${prefix}-row-group .${prefix}-kv-val`).get("color")).toBe(token("text-2"));
        });

        it("a state value is a chip in its tone", () => {
            for (const [state, tone] of [["ok", "ok"], ["error", "error"]]) {
                const chip = declarationsOf(rules, `.${prefix}-row-group .${prefix}-kv-val.${state}`);
                expect(chip.get("display"), state).toBe("inline-flex");
                expect(chip.get("height"), state).toBe("20px");
                expect(chip.get("padding"), state).toBe("0 8px");
                expect(chip.get("border-radius"), state).toBe("10px");
                expect(chip.get("color"), state).toBe(token(`tone-${tone}-on-tint`));
                expect(chip.get("background"), state).toBe(`color-mix(in srgb, ${token(`tone-${tone}`)} ${token("tint")}, transparent)`);
            }
        });

        it("a control pair holds the field and its small button on one line", () => {
            const pair = declarationsOf(rules, `.${prefix}-control-pair`);
            expect(pair.get("display")).toBe("flex");
            expect(pair.get("align-items")).toBe("center");
            expect(pair.get("gap")).toBe("8px");
            expect(pair.get("min-width")).toBe("0");
            expect(declarationsOf(rules, `.${prefix}-control-pair > .${prefix}-input`).get("flex")).toBe("1 1 auto");
            expect(declarationsOf(rules, `.${prefix}-control-pair > .${prefix}-btn`).get("flex")).toBe("0 0 auto");
        });

        it("a button pair shares its row equally and a danger button sits alone at the right", () => {
            const pair = declarationsOf(rules, `.${prefix}-btn-pair`);
            expect(pair.get("display")).toBe("grid");
            expect(pair.get("grid-template-columns")).toBe("repeat(2, minmax(0, 1fr))");
            expect(pair.get("gap")).toBe("8px");
            const danger = declarationsOf(rules, `.${prefix}-btn-pair > .${prefix}-btn-danger`);
            expect(danger.get("grid-column")).toBe("1 / -1");
            expect(danger.get("justify-self")).toBe("end");
        });

        it("a read-only row is set in 12/16 like every other row, and its numbers use tabular figures", () => {
            const row = declarationsOf(rules, `.${prefix}-row-group > .${prefix}-kv-row`);
            expect(row.get("font-size")).toBe(token("font-sm"));
            expect(row.get("line-height")).toBe("16px");
            expect(declarationsOf(rules, `.${prefix}-row-group .${prefix}-kv-val`).get("font-variant-numeric")).toBe("tabular-nums");
        });

        it("a state chip carries the 6 px status dot with a 5 px gap, as the Jobs and Approvals chips do", () => {
            for (const state of ["ok", "error"]) {
                expect(declarationsOf(rules, `.${prefix}-row-group .${prefix}-kv-val.${state}`).get("gap"), state).toBe("5px");
                const dot = declarationsOf(rules, `.${prefix}-row-group .${prefix}-kv-val.${state}::before`);
                expect(dot.get("content"), state).toBe('""');
                expect(dot.get("width"), state).toBe("6px");
                expect(dot.get("height"), state).toBe("6px");
                expect(dot.get("border-radius"), state).toBe("3px");
                expect(dot.get("background"), state).toBe("currentColor");
            }
        });

        it("a message inside a section is 11/14 small text and takes no line while it is empty", () => {
            const status = declarationsOf(rules, `.${prefix}-section .${prefix}-status`);
            expect(status.get("font-size")).toBe(token("font-xs"));
            expect(status.get("line-height")).toBe("14px");
            expect(status.get("min-height")).toBe("0");
            expect(declarationsOf(rules, `.${prefix}-section .${prefix}-status:empty`).get("display")).toBe("none");
        });

        it("an env-locked field is one step below its parent: surface 1 on a row, the canvas on a card", () => {
            expect(declarationsOf(rules, `.${prefix}-input:disabled, .${prefix}-textarea:disabled`).get("background")).toBe(token("canvas"));
            expect(declarationsOf(rules, `.${prefix}-row-group .${prefix}-input:disabled`).get("background")).toBe(token("surface-1"));
        });

        it("the help button reads in the secondary ink on a face without the 2/4 drop shadow", () => {
            const help = declarationsOf(rules, `.${prefix}-help-btn`);
            expect(help.get("color")).toBe(token("text-2"));
            expect(help.get("box-shadow")).toBe(token("shadow-help"));
        });

        it("a collapsed disclosure card is only its header row; an expanded one keeps the 12 px board gap under the 8 px content margin", () => {
            const collapsed = declarationsOf(rules, `.${prefix}-collapsible-section:has(.${prefix}-collapsible-header[aria-expanded="false"])`);
            expect(collapsed.get("padding-top")).toBe("0");
            expect(collapsed.get("padding-bottom")).toBe("0");
            expect(declarationsOf(rules, `.${prefix}-collapsible-section`).get("gap")).toBe("4px");
        });

        it("the disclosure's description sits inside the content with its own spacing", () => {
            expect(declarationsOf(rules, `.${prefix}-collapsible-content > .${prefix}-note`).get("margin")).toBe("0 0 12px");
        });
    });
}

for (const { name, prefix } of SHEETS) {
    describe(`the help button shadow token (${name} sheet)`, () => {
        it("is defined for the dark and the light theme", () => {
            const sheet = readRepoFile(name === "core" ? "web/styles/openclaw_core.css" : "web/styles/openclaw_legacy_aliases.css");
            const definitions = sheet.match(new RegExp(`--${prefix}-shadow-help:`, "g")) || [];
            expect(definitions).toHaveLength(2);
        });
    });
}

describe("Settings model controls (core sheet)", () => {
    const rules = SHEETS[0].rules;

    it("the model controls wrap inside the control column and the status takes its own line", () => {
        expect(declarationsOf(rules, ".openclaw-model-controls").get("flex-wrap")).toBe("wrap");
        expect(declarationsOf(rules, ".openclaw-model-controls > .openclaw-input").get("min-width")).toBe("min(100%, 120px)");
        const status = declarationsOf(rules, ".openclaw-model-controls > .openclaw-status");
        expect(status.get("flex-basis")).toBe("100%");
        expect(declarationsOf(rules, ".openclaw-model-controls > .openclaw-status:empty").get("display")).toBe("none");
    });
});
