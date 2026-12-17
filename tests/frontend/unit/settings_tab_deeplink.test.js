import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createCollapsibleSection } from "../../../web/tabs/settings_tab_dom.js";
import { renderSettingsLogs } from "../../../web/tabs/settings_tab_logs.js";

// The settings deep link #settings/secrets expands the collapsed key store through the same state function the click
// uses, so the content, the chevron drawing and aria-expanded cannot disagree after a deep link.

let originalHash;

beforeEach(() => {
    originalHash = window.location.hash;
    document.body.replaceChildren();
});

afterEach(() => {
    window.location.hash = originalHash;
});

function renderWith(hash) {
    window.location.hash = hash;
    const scroll = document.createElement("div");
    document.body.appendChild(scroll);
    const { container, content } = createCollapsibleSection("UI Key Store (Advanced)", "text", false);
    scroll.appendChild(container);
    const queue = [];
    scroll.scrollIntoView = () => {};
    container.scrollIntoView = () => {};
    renderSettingsLogs({ scroll, logRes: { ok: true, data: { content: ["line"] } }, schedule: (fn) => { queue.push(fn); } });
    return { container, content, queue, header: container.querySelector(".openclaw-collapsible-header") };
}

describe("settings deep link to the key store", () => {
    it("expands the section, draws the chevron down and sets aria-expanded together", () => {
        const { content, queue, header } = renderWith("#settings/secrets");
        expect(content.style.display).toBe("none");
        expect(header.getAttribute("aria-expanded")).toBe("false");
        queue[0]();
        expect(content.style.display).toBe("block");
        expect(header.getAttribute("aria-expanded")).toBe("true");
        expect(header.querySelector("path").getAttribute("d")).toBe("m6 9 6 6 6-6");
    });

    it("leaves the section collapsed for any other target", () => {
        const { content, queue, header } = renderWith("#settings/logs");
        queue[0]();
        expect(content.style.display).toBe("none");
        expect(header.getAttribute("aria-expanded")).toBe("false");
    });
});
