import { beforeEach, describe, expect, it, vi } from "vitest";

import "./support/host_api_stub.js";
import "./support/host_app_stub.js";

vi.mock("../../../web/openclaw_api.js", () => ({
    openclawApi: { _path: (path) => path, fetch: vi.fn(async () => ({ ok: false })) },
}));
vi.mock("../../../web/openclaw_ui.js", () => ({
    openclawUI: { showBanner: vi.fn() },
}));

import { ParameterLabTab } from "../../../web/tabs/parameter_lab_tab.js";

// The Parameter Lab page has no shared scroll area: its page root is the element the capsule clearance pads, and its
// own scroller (the main column) sits below the title block. Exactly one padded top element per page, none nested.

beforeEach(() => {
    document.body.replaceChildren();
});

describe("Parameter Lab page clearance", () => {
    it("the page root is the lab container, with no shared scroll area inside it", () => {
        const container = document.createElement("div");
        document.body.appendChild(container);
        ParameterLabTab.render(container);
        expect(container.classList.contains("openclaw-lab-container")).toBe(true);
        expect(container.querySelectorAll(".openclaw-scroll-area")).toHaveLength(0);
        expect(container.querySelectorAll(".openclaw-lab-container")).toHaveLength(0);
        expect(container.querySelectorAll(".openclaw-lab-main")).toHaveLength(1);
        // The title block comes before the scroller, so the scroller's top is already below the capsule.
        const order = [...container.children].map((node) => node.classList[0]);
        expect(order.indexOf("openclaw-lab-header")).toBeLessThan(order.indexOf("openclaw-lab-main"));
    });
});
