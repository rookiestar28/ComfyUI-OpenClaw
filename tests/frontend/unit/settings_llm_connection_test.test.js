import { beforeEach, describe, expect, it, vi } from "vitest";

import { getAdminErrorMessage } from "../../../web/admin_errors.js";
import { renderSettingsLlm } from "../../../web/tabs/settings_tab_llm.js";

// The API wrapper answers {ok: true, status, data} for every HTTP 200, so the outcome of a connection test is in the
// body. These results have the wrapper's shape.

beforeEach(() => {
    document.body.replaceChildren();
});

async function runTest(result) {
    const scroll = document.createElement("div");
    document.body.appendChild(scroll);
    const api = { testLLM: vi.fn(async () => result) };
    renderSettingsLlm({
        scroll,
        configRes: { ok: true, data: { config: { provider: "openai", model: "m" }, providers: [{ id: "openai", label: "OpenAI" }] } },
        api,
        session: { getAdminToken: () => "", setAdminToken: () => {} },
        getAdminErrorMessage,
        isCurrent: () => true,
    });
    const button = [...scroll.querySelectorAll("button")].find((b) => b.textContent === "Test Connection");
    await button.onclick();
    const status = [...scroll.querySelectorAll(".openclaw-status")].find((el) => el.textContent.match(/^[✓✗]/));
    return { status, button };
}

describe("settings connection test", () => {
    it("shows the answer of the model on success", async () => {
        const { status, button } = await runTest({ ok: true, status: 200, data: { ok: true, response: "OK" } });
        expect(status.textContent).toBe('✓ Success! "OK"');
        expect(status.classList.contains("ok")).toBe(true);
        expect(button.disabled).toBe(false);
    });

    it("reports an empty answer as a failure, in words", async () => {
        const { status, button } = await runTest({ ok: true, status: 200, data: { ok: false, error: "llm_test_empty_response" } });
        expect(status.textContent).toBe("✗ The model returned an empty answer.");
        expect(status.classList.contains("error")).toBe(true);
        expect(button.disabled).toBe(false);
    });

    it("keeps the error of a failed request", async () => {
        const { status } = await runTest({ ok: false, status: 500, error: "llm_test_failed", data: { ok: false, error: "llm_test_failed" } });
        expect(status.textContent).toBe("✗ llm_test_failed");
        expect(status.classList.contains("error")).toBe(true);
    });
});
