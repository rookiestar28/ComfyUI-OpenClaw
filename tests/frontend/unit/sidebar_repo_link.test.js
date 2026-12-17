import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../web/openclaw_api.js", () => ({
    openclawApi: {
        getCapabilities: vi.fn(async () => ({ ok: false })),
        getHealth: vi.fn(() => new Promise(() => {})),
        subscribeEvents: vi.fn(() => ({ close: vi.fn() })),
        fetch: vi.fn(async () => ({ ok: false })),
        _path: vi.fn((path) => path),
    },
}));

vi.mock("../../../web/openclaw_tabs.js", () => ({
    tabManager: {
        tabs: {},
        activateTab: vi.fn(),
        init: vi.fn(),
        releaseTrack: vi.fn(),
    },
}));

const { OpenClawUI } = await import("../../../web/openclaw_ui.js");

// The header's repository link shows the short word GitHub; the full phrase stays as its title and accessible name,
// so the link keeps the name it had while the header gains room for the version and the badges.

beforeEach(() => {
    document.body.replaceChildren();
});

describe("header repository link", () => {
    it("shows GitHub and keeps View on GitHub as title and aria-label", () => {
        const container = document.createElement("div");
        document.body.appendChild(container);
        const ui = new OpenClawUI();
        ui.mount(container);
        const link = container.querySelector("a.openclaw-repo-link");
        expect(link).not.toBeNull();
        expect(link.textContent).toBe("GitHub");
        expect(link.title).toBe("View on GitHub");
        expect(link.getAttribute("aria-label")).toBe("View on GitHub");
        expect(link.getAttribute("href")).toBe("https://github.com/rookiestar28/ComfyUI-OpenClaw");
        expect(link.target).toBe("_blank");
        ui.unmount();
    });

    it("draws a decorative arrow after the word without changing the link's text or name", () => {
        const container = document.createElement("div");
        document.body.appendChild(container);
        const ui = new OpenClawUI();
        ui.mount(container);
        const link = container.querySelector("a.openclaw-repo-link");
        const icon = link.querySelector("svg");
        expect(icon).not.toBeNull();
        expect(icon.getAttribute("aria-hidden")).toBe("true");
        expect(icon.getAttribute("width")).toBe("12");
        expect(link.lastElementChild).toBe(icon);
        expect(link.textContent).toBe("GitHub");
        ui.unmount();
    });
});
