import { beforeEach, describe, expect, it } from "vitest";

import { getAdminErrorMessage } from "../../../web/admin_errors.js";
import { renderSettingsLlm } from "../../../web/tabs/settings_tab_llm.js";

beforeEach(() => {
    document.body.replaceChildren();
});

function render(data) {
    const scroll = document.createElement("div");
    document.body.appendChild(scroll);
    renderSettingsLlm({
        scroll,
        configRes: {
            ok: true,
            data: { config: { provider: "openai", model: "gpt-4o" }, providers: [{ id: "openai", label: "OpenAI" }], ...data },
        },
        api: {},
        session: { getAdminToken: () => "", setAdminToken: () => {} },
        getAdminErrorMessage,
        isCurrent: () => true,
    });
    return scroll;
}

const notice = (scroll) => scroll.querySelector("[data-model-notice]");

describe("settings model retirement notice", () => {
    it("says that the model will be shut down, under the Model row", () => {
        const scroll = render({ model_notice: { code: "llm_model_retiring", date: "2027-01-14", replacement: "gpt-6-luna" } });
        const el = notice(scroll);
        expect(el.textContent).toBe(
            "gpt-4o will be shut down by its provider on 2027-01-14. Choose a current model, for example gpt-6-luna.",
        );
        expect(el.closest(".openclaw-form-row").querySelector("label").textContent).toBe("Model");
        expect(el.classList.contains("openclaw-status")).toBe(true);
    });

    it("says that the model was shut down from that date", () => {
        const scroll = render({ model_notice: { code: "llm_model_retired", date: "2027-01-14", replacement: "gpt-6-luna" } });
        expect(notice(scroll).textContent).toBe(
            "gpt-4o was shut down by its provider on 2027-01-14. Choose a current model, for example gpt-6-luna.",
        );
    });

    it("shows names as text, never as markup", () => {
        const scroll = render({
            config: { provider: "openai", model: "<img src=x>" },
            model_notice: { code: "llm_model_retired", date: "2027-01-14", replacement: "<b>x</b>" },
        });
        expect(notice(scroll).children.length).toBe(0);
        expect(notice(scroll).textContent).toContain("<img src=x>");
        expect(notice(scroll).textContent).toContain("<b>x</b>");
    });

    it("shows nothing without a notice", () => {
        expect(notice(render({ model_notice: null }))).toBeNull();
        expect(notice(render({}))).toBeNull();
        expect(notice(render({ model_notice: { code: "something_else" } }))).toBeNull();
    });
});
