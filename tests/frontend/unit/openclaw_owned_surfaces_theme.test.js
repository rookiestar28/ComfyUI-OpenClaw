import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

const { ErrorBoundary } = await import("../../../web/ErrorBoundary.js");
const { OpenClawActions } = await import("../../../web/openclaw_actions.js");
const { OpenClawUI } = await import("../../../web/openclaw_ui.js");
const { showToast } = await import("../../../web/openclaw_utils.js");
const { showHelpModal } = await import("../../../web/tabs/settings_tab_dom.js");

// OpenClaw's own surfaces that render outside the themed sidebar root (a toast, the blocked toast, the help modal,
// the floating panel and the error boundary box) follow the sidebar's resolved theme: each carries
// data-openclaw-theme from the same resolver, on OpenClaw-owned elements only. Transient surfaces take the theme
// at creation; the floating panel and an open modal follow a host switch. jsdom computes no colour scheme, so the
// host is a mocked getComputedStyle that reports the scheme under test.

let scheme = "dark";

function useScheme(next) {
    scheme = next;
    vi.spyOn(window, "getComputedStyle").mockImplementation(() => ({
        colorScheme: scheme,
        getPropertyValue: () => "",
    }));
}

async function hostSwitchesTo(next) {
    useScheme(next);
    // The host flips a class or style on html: the observer callback runs as a microtask.
    document.documentElement.setAttribute("data-host-switch", next);
    await new Promise((resolve) => setTimeout(resolve, 0));
}

function theme(element) {
    return element.getAttribute("data-openclaw-theme");
}

beforeEach(() => {
    document.body.replaceChildren();
    document.documentElement.removeAttribute("data-host-switch");
    useScheme("dark");
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.body.replaceChildren();
});

describe.each(["dark", "light"])("owned surfaces in a %s host", (hostScheme) => {
    beforeEach(() => useScheme(hostScheme));

    it("a toast takes the theme at creation", () => {
        showToast("hello", "info", { persist: false });
        const toast = document.body.querySelector(".openclaw-toast");
        expect(theme(toast)).toBe(hostScheme);
        expect(toast.classList.contains("moltbot-toast")).toBe(true);
    });

    it("the blocked toast takes the theme at creation and carries its legacy twin", () => {
        const actions = new OpenClawActions({ showBanner: vi.fn(), showConfirm: vi.fn() }, { tabs: { tabs: {}, activateTab: vi.fn() }, capabilities: { actions: {} } });
        actions._showBlockedToast("doctor", "Use the control plane.");
        const toast = document.body.querySelector(".openclaw-blocked-toast");
        expect(theme(toast)).toBe(hostScheme);
        expect(toast.classList.contains("moltbot-blocked-toast")).toBe(true);
    });

    it("the error boundary box takes the theme at creation", () => {
        const container = document.createElement("div");
        document.body.appendChild(container);
        new ErrorBoundary("Probe").showFallback(container, new Error("boom"));
        const box = container.querySelector(".openclaw-error-boundary");
        expect(theme(box)).toBe(hostScheme);
        expect(box.classList.contains("moltbot-error-boundary")).toBe(true);
    });

    it("the help modal overlay takes the theme when it opens", () => {
        showHelpModal("Title", "<p>Body</p>");
        expect(theme(document.body.querySelector(".openclaw-modal-overlay"))).toBe(hostScheme);
    });

    it("the floating panel takes the theme when it is created", () => {
        const ui = new OpenClawUI();
        ui.toggleFloatingPanel();
        expect(theme(document.body.querySelector(".openclaw-floating-panel"))).toBe(hostScheme);
    });

    it("writes the attribute on OpenClaw-owned elements only", () => {
        showToast("hello", "info", { persist: false });
        showHelpModal("Title", "<p>Body</p>");
        expect(document.documentElement.hasAttribute("data-openclaw-theme")).toBe(false);
        expect(document.body.hasAttribute("data-openclaw-theme")).toBe(false);
        const owned = [...document.querySelectorAll("[data-openclaw-theme]")];
        expect(owned.length).toBeGreaterThan(0);
        for (const element of owned) {
            expect(/(^|\s)(openclaw|moltbot)-/.test(element.className)).toBe(true);
        }
    });
});

describe("a host theme switch while surfaces are open", () => {
    it("re-themes an open modal and the floating panel together", async () => {
        const ui = new OpenClawUI();
        ui.toggleFloatingPanel();
        showHelpModal("Title", "<p>Body</p>");
        const panel = document.body.querySelector(".openclaw-floating-panel");
        const overlay = document.body.querySelector(".openclaw-modal-overlay");
        expect([theme(panel), theme(overlay)]).toEqual(["dark", "dark"]);

        await hostSwitchesTo("light");
        expect([theme(panel), theme(overlay)]).toEqual(["light", "light"]);

        await hostSwitchesTo("dark");
        expect([theme(panel), theme(overlay)]).toEqual(["dark", "dark"]);
    });

    it("a closed modal stops following the host and a second modal replaces the first cleanly", async () => {
        showHelpModal("First", "<p>One</p>");
        const first = document.body.querySelector(".openclaw-modal-overlay");
        showHelpModal("Second", "<p>Two</p>");
        const second = document.body.querySelector(".openclaw-modal-overlay");
        expect(second).not.toBe(first);
        expect(first.isConnected).toBe(false);

        await hostSwitchesTo("light");
        expect(theme(second)).toBe("light");
        // The removed overlay was released: it keeps the theme it had when it closed.
        expect(theme(first)).toBe("dark");

        second.querySelector("button").click();
        expect(second.isConnected).toBe(false);
        await hostSwitchesTo("dark");
        expect(theme(second)).toBe("light");
    });

    it("a modal removed by any other path stops being observed on the next host change", async () => {
        const disconnects = [];
        const RealObserver = globalThis.MutationObserver;
        vi.stubGlobal("MutationObserver", class extends RealObserver {
            disconnect() {
                disconnects.push(this);
                super.disconnect();
            }
        });
        showHelpModal("Title", "<p>Body</p>");
        const overlay = document.body.querySelector(".openclaw-modal-overlay");
        expect(disconnects).toHaveLength(0);

        // Removed directly (a re-render, an unmount, a future Escape handler): no release call ran.
        overlay.remove();
        await hostSwitchesTo("light");
        expect(disconnects).toHaveLength(1);
        // The detached overlay was not re-themed, and a later switch finds nothing left to observe for it.
        expect(theme(overlay)).toBe("dark");
        await hostSwitchesTo("dark");
        expect(disconnects).toHaveLength(1);
        vi.unstubAllGlobals();
    });

    it("a toast keeps the theme it was created with", async () => {
        showToast("hello", "info", { persist: false, durationMs: 60000 });
        const toast = document.body.querySelector(".openclaw-toast");
        expect(theme(toast)).toBe("dark");
        await hostSwitchesTo("light");
        expect(theme(toast)).toBe("dark");
    });
});
