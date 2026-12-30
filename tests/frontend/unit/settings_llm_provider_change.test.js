import { beforeEach, describe, expect, it, vi } from "vitest";

import { getAdminErrorMessage } from "../../../web/admin_errors.js";
import { renderSettingsLlm } from "../../../web/tabs/settings_tab_llm.js";

// A base URL belongs to the provider it was saved with: sent with another provider, it would take that provider's
// key to a foreign host.

const SAVED = "http://192.168.1.20:8000/v1";

beforeEach(() => {
    document.body.replaceChildren();
});

function render({ sources = {}, api = {} } = {}) {
    const scroll = document.createElement("div");
    document.body.appendChild(scroll);
    renderSettingsLlm({
        scroll,
        configRes: {
            ok: true,
            data: {
                config: { provider: "openai", model: "m", base_url: SAVED },
                sources,
                providers: [
                    { id: "openai", label: "OpenAI", default_model: "openai-default" },
                    { id: "groq", label: "Groq", default_model: "groq-default" },
                ],
            },
        },
        api,
        session: { getAdminToken: () => "", setAdminToken: () => {} },
        getAdminErrorMessage,
        isCurrent: () => true,
    });
    const provider = scroll.querySelector("select");
    const baseUrl = [...scroll.querySelectorAll("input")].find((el) => el.placeholder === "Leave empty for provider default");
    const model = scroll.querySelector("input[list]");
    const choose = (id) => {
        provider.value = id;
        provider.onchange();
    };
    const button = (text) => [...scroll.querySelectorAll("button")].find((b) => b.textContent === text);
    return { baseUrl, model, choose, button };
}

describe("settings provider change", () => {
    it("clears the base URL for another provider and restores it on return", () => {
        const { baseUrl, choose } = render();
        expect(baseUrl.value).toBe(SAVED);
        choose("groq");
        expect(baseUrl.value).toBe("");
        choose("openai");
        expect(baseUrl.value).toBe(SAVED);
    });

    it("leaves a base URL that the environment locks", () => {
        const { baseUrl, choose } = render({ sources: { base_url: "env" } });
        choose("groq");
        expect(baseUrl.value).toBe(SAVED);
    });

    it("tests the other provider without the saved base URL", async () => {
        const api = { testLLM: vi.fn(async () => ({ ok: true, status: 200, data: { ok: true, response: "OK" } })) };
        const { choose, button } = render({ api });
        choose("groq");
        await button("Test Connection").onclick();
        expect(api.testLLM.mock.calls[0]).toBeDefined();
        const sent = api.testLLM.mock.calls[0].find((arg) => arg && typeof arg === "object");
        expect(sent).toMatchObject({ provider: "groq", base_url: "", model: "groq-default" });
    });

    it("fills in the default model of another provider and restores the saved one on return", () => {
        const { model, choose } = render();
        expect(model.value).toBe("m");
        choose("groq");
        expect(model.value).toBe("groq-default");
        choose("openai");
        expect(model.value).toBe("m");
    });

    it("leaves a model that the environment locks", () => {
        const { model, choose } = render({ sources: { model: "env" } });
        choose("groq");
        expect(model.value).toBe("m");
    });
});
