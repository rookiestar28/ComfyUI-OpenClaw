import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { renderSettingsLlm } from "../../../web/tabs/settings_tab_llm.js";
import { renderSettingsSecrets } from "../../../web/tabs/settings_tab_secrets.js";
import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

// Board 05 draws the save actions as blue primary buttons, the checks as neutral secondary buttons and the clear
// action as the danger button. A plain `.openclaw-btn` is the neutral face, so a save button without the primary
// class looks the same as Test Connection.

const session = { getAdminToken: () => "", setAdminToken() {} };
const CONFIG = {
    ok: true,
    data: {
        config: { provider: "ollama", model: "llama3.1:8b", base_url: "http://127.0.0.1:11434/v1", timeout_sec: 120, max_retries: 3 },
        sources: {},
        providers: [{ id: "ollama", label: "Ollama (local)", requires_key: false }],
        apply: {},
        schema: {},
    },
};

let originalHash;
beforeEach(() => {
    originalHash = window.location.hash;
    window.location.hash = "";
    document.body.replaceChildren();
});
afterEach(() => {
    window.location.hash = originalHash;
});

function mount() {
    const scroll = document.createElement("div");
    document.body.appendChild(scroll);
    renderSettingsLlm({ scroll, configRes: CONFIG, api: {}, session, getAdminErrorMessage: () => "", isCurrent: () => true });
    renderSettingsSecrets({ scroll, configRes: CONFIG, api: {}, session, container: scroll, isCurrent: () => true });
    return scroll;
}

function button(scroll, text) {
    const found = Array.from(scroll.querySelectorAll("button")).find((node) => node.textContent.trim() === text);
    expect(found, `button ${text}`).toBeDefined();
    return found;
}

describe("Settings button faces", () => {
    it("Save and Save Key carry the primary class pair", () => {
        const scroll = mount();
        for (const text of ["Save", "Save Key"]) {
            const node = button(scroll, text);
            expect(node.classList.contains("openclaw-btn-primary"), `${text} primary`).toBe(true);
            expect(node.classList.contains("moltbot-btn-primary"), `${text} primary legacy twin`).toBe(true);
            expect(node.classList.contains("openclaw-btn-danger"), `${text} is not danger`).toBe(false);
        }
    });

    it("Test Connection and Check Status stay secondary", () => {
        const scroll = mount();
        for (const text of ["Test Connection", "Check Status"]) {
            const node = button(scroll, text);
            expect(node.classList.contains("openclaw-btn-primary"), `${text} not primary`).toBe(false);
            expect(node.classList.contains("openclaw-btn-danger"), `${text} not danger`).toBe(false);
        }
    });

    it("Clear Stored Key carries the danger class pair and is not primary", () => {
        const node = button(mount(), "Clear Stored Key");
        expect(node.classList.contains("openclaw-btn-danger")).toBe(true);
        expect(node.classList.contains("moltbot-btn-danger")).toBe(true);
        expect(node.classList.contains("openclaw-btn-primary")).toBe(false);
    });

    it("the primary rule draws the blue face in both sheets", () => {
        for (const [file, prefix] of [["web/styles/openclaw_core.css", "openclaw"], ["web/styles/openclaw_legacy_aliases.css", "moltbot"]]) {
            const rules = parseCssRules(readRepoFile(file));
            const rule = rules.find((r) => r.media === "" && r.selector.split(",").map((s) => s.trim()).includes(`.${prefix}-btn-primary`));
            expect(rule, `${prefix} primary rule`).toBeDefined();
            const declarations = new Map(rule.declarations);
            expect(declarations.get("background")).toBe(`var(--${prefix}-face-primary)`);
        }
    });
});
