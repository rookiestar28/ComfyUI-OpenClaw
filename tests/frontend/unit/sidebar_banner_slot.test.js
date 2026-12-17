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
const { OpenClawBannerManager } = await import("../../../web/openclaw_banner_manager.js");

// The title bar and the tab track are one layer of chrome (board 03), held in one capsule above the page. The shared
// banner slot belongs below the track, inside that capsule and last in it; a banner that renders between the title bar and
// the track splits the layer.

const BANNER = { id: "plan-ready", severity: "info", message: "Plan generated: 4 runs.", ttl_ms: 0 };

function mounted() {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const ui = new OpenClawUI();
    ui.mount(container);
    return { ui, root: container.querySelector(".openclaw-sidebar-container") };
}

const childClasses = (root) => Array.from(root.children).map((node) => node.className.split(" ")[0]);

beforeEach(() => {
    document.body.replaceChildren();
});

describe("shared banner slot", () => {
    it("renders directly below the track, last inside the capsule that holds the chrome", () => {
        const { ui, root } = mounted();
        ui.showBanner(BANNER);
        const banner = root.querySelector(".openclaw-banner");
        expect(banner).not.toBeNull();
        expect(banner.previousElementSibling).toBe(root.querySelector(".openclaw-tabs"));
        expect(banner.parentElement).toBe(root.querySelector(".openclaw-chrome"));
        expect(banner.nextElementSibling).toBeNull();
        ui.unmount();
    });

    it("renders nothing between the title bar and the track", () => {
        const { ui, root } = mounted();
        ui.showBanner(BANNER);
        const order = childClasses(root);
        // The capsule holds the title bar, the track and the banner and nothing else; the Alerts panel sits beside it.
        expect(childClasses(root.querySelector(".openclaw-chrome"))).toEqual(["openclaw-header", "openclaw-tabs", "openclaw-banner"]);
        expect(root.querySelector(".openclaw-notification-panel").hidden).toBe(true);
        expect(order).toEqual(["openclaw-chrome", "openclaw-notification-panel", "openclaw-content"]);
        ui.unmount();
    });

    it("keeps its place when the page content is replaced by a tab switch", () => {
        const { ui, root } = mounted();
        ui.showBanner(BANNER);
        const banner = root.querySelector(".openclaw-banner");
        const content = root.querySelector(".openclaw-content");
        content.replaceChildren(document.createElement("section"));
        content.replaceChildren(document.createElement("article"));
        expect(root.querySelector(".openclaw-banner")).toBe(banner);
        expect(banner.previousElementSibling).toBe(root.querySelector(".openclaw-tabs"));
        expect(banner.nextElementSibling).toBeNull();
        expect(content.previousElementSibling).toBe(root.querySelector(".openclaw-notification-panel"));
        ui.unmount();
    });

    it("reuses the one banner for a second message and keeps its place", () => {
        const { ui, root } = mounted();
        ui.showBanner(BANNER);
        ui.showBanner({ ...BANNER, id: "second", message: "Another message." });
        const banners = root.querySelectorAll(".openclaw-banner");
        expect(banners.length).toBe(1);
        expect(banners[0].textContent).toContain("Another message.");
        expect(banners[0].previousElementSibling).toBe(root.querySelector(".openclaw-tabs"));
        ui.unmount();
    });
});

describe("banner manager placement fallbacks", () => {
    function managerFor(html) {
        document.body.innerHTML = `<div class="openclaw-sidebar-container">${html}</div>`;
        const manager = new OpenClawBannerManager({ notifications: { notify: vi.fn() } });
        const container = document.querySelector(".openclaw-sidebar-container");
        manager.bind(container);
        return { manager, container };
    }

    it("goes after the track when the track exists, whatever sits between the header and the track", () => {
        const { manager, container } = managerFor(
            '<div class="openclaw-header"></div><div class="openclaw-notification-panel"></div>' +
                '<div class="openclaw-tabs"></div><div class="openclaw-content"></div>'
        );
        manager.showBanner(BANNER);
        expect(container.querySelector(".openclaw-banner").previousElementSibling.className).toBe("openclaw-tabs");
    });

    it("goes before the page content when there is no track", () => {
        const { manager, container } = managerFor('<div class="openclaw-header"></div><div class="openclaw-content"></div>');
        manager.showBanner(BANNER);
        expect(container.querySelector(".openclaw-banner").nextElementSibling.className).toBe("openclaw-content");
    });

    it("falls back to the place after the title bar only when neither track nor content exists", () => {
        const { manager, container } = managerFor('<div class="openclaw-header"></div>');
        manager.showBanner(BANNER);
        expect(container.querySelector(".openclaw-banner").previousElementSibling.className).toBe("openclaw-header");
    });
});
