import { afterEach, describe, expect, it, vi } from "vitest";

import {
    applyOpenClawTheme,
    observeOpenClawTheme,
    resolveOpenClawTheme,
} from "../../../web/openclaw_theme.js";

// The resolver reads the host theme in a fixed order and never touches a host element:
//   1. the computed `color-scheme` on :root ("light" or "dark"; "normal" and combined values do not decide),
//   2. a `dark-theme` class on html or body,
//   3. the relative luminance of the computed --comfy-menu-bg (light above 0.5),
//   4. otherwise dark.
// jsdom does not compute `color-scheme` or custom properties, so each case injects a small view object.

function view({ colorScheme = "", menuBg = "" } = {}) {
    return {
        getComputedStyle: () => ({
            colorScheme,
            getPropertyValue: (name) => (name === "--comfy-menu-bg" ? menuBg : ""),
        }),
    };
}

function docWith({ htmlClass = "", bodyClass = "" } = {}) {
    document.documentElement.className = htmlClass;
    document.body.className = bodyClass;
    return document;
}

afterEach(() => {
    document.documentElement.className = "";
    document.documentElement.removeAttribute("style");
    document.body.className = "";
    document.body.replaceChildren();
    vi.restoreAllMocks();
});

describe("resolveOpenClawTheme: order of signals", () => {
    it.each([
        ["light", "light"],
        ["dark", "dark"],
        ["light only", "light"],
        ["dark only", "dark"],
    ])("the computed color-scheme %s decides first", (colorScheme, expected) => {
        // The host class and the menu colour say the opposite: color-scheme must win.
        const opposite = expected === "light" ? "dark-theme" : "";
        const menuBg = expected === "light" ? "#000000" : "#ffffff";
        expect(resolveOpenClawTheme(docWith({ bodyClass: opposite }), view({ colorScheme, menuBg }))).toBe(expected);
    });

    it.each(["normal", "", "light dark", "dark light"])("color-scheme %j does not decide; the next signal does", (colorScheme) => {
        expect(resolveOpenClawTheme(docWith({ bodyClass: "dark-theme" }), view({ colorScheme, menuBg: "#ffffff" }))).toBe("dark");
        expect(resolveOpenClawTheme(docWith(), view({ colorScheme, menuBg: "#ffffff" }))).toBe("light");
    });

    it("a dark-theme class on html decides before the menu colour", () => {
        expect(resolveOpenClawTheme(docWith({ htmlClass: "dark-theme" }), view({ menuBg: "#ffffff" }))).toBe("dark");
    });

    it("a dark-theme class on body decides before the menu colour", () => {
        expect(resolveOpenClawTheme(docWith({ bodyClass: "other dark-theme" }), view({ menuBg: "#ffffff" }))).toBe("dark");
    });

    it("falls back to the menu colour luminance, light above 0.5", () => {
        expect(resolveOpenClawTheme(docWith(), view({ menuBg: "#f5f5f7" }))).toBe("light");
        expect(resolveOpenClawTheme(docWith(), view({ menuBg: "rgb(250, 250, 250)" }))).toBe("light");
        expect(resolveOpenClawTheme(docWith(), view({ menuBg: "#222222" }))).toBe("dark");
        expect(resolveOpenClawTheme(docWith(), view({ menuBg: "rgb(34, 34, 34)" }))).toBe("dark");
    });

    it("uses the sRGB relative luminance, not the average of the channels", () => {
        // Pure green is luminance 0.7152 (light); pure blue is 0.0722 (dark).
        expect(resolveOpenClawTheme(docWith(), view({ menuBg: "#00ff00" }))).toBe("light");
        expect(resolveOpenClawTheme(docWith(), view({ menuBg: "#0000ff" }))).toBe("dark");
        // A mid grey just below and just above the 0.5 relative-luminance line (about #bcbcbc).
        expect(resolveOpenClawTheme(docWith(), view({ menuBg: "#bababa" }))).toBe("dark");
        expect(resolveOpenClawTheme(docWith(), view({ menuBg: "#bebebe" }))).toBe("light");
    });

    it.each(["", "   ", "transparent", "rgba(0, 0, 0, 0)", "not-a-colour", "var(--x)", "#12"])("an unreadable menu colour %j resolves to dark", (menuBg) => {
        expect(resolveOpenClawTheme(docWith(), view({ menuBg }))).toBe("dark");
    });

    it("resolves to dark when the view cannot compute styles", () => {
        expect(resolveOpenClawTheme(docWith(), {})).toBe("dark");
        expect(resolveOpenClawTheme(docWith(), { getComputedStyle: () => { throw new Error("detached"); } })).toBe("dark");
        expect(resolveOpenClawTheme(null, null)).toBe("dark");
    });
});

describe("applyOpenClawTheme", () => {
    it("writes data-openclaw-theme on the container only and returns the value", () => {
        document.body.innerHTML = '<div class="openclaw-sidebar-container" id="c"></div><div id="host"></div>';
        const container = document.getElementById("c");

        const value = applyOpenClawTheme(container, docWith({ htmlClass: "dark-theme" }), view());
        expect(value).toBe("dark");
        expect(container.getAttribute("data-openclaw-theme")).toBe("dark");
        expect(document.documentElement.hasAttribute("data-openclaw-theme")).toBe(false);
        expect(document.body.hasAttribute("data-openclaw-theme")).toBe(false);
        expect(document.getElementById("host").hasAttribute("data-openclaw-theme")).toBe(false);

        document.documentElement.className = "";
        expect(applyOpenClawTheme(container, document, view({ colorScheme: "light" }))).toBe("light");
        expect(container.getAttribute("data-openclaw-theme")).toBe("light");
    });

    it("does not rewrite an attribute that already has the value", () => {
        const container = document.createElement("div");
        container.setAttribute("data-openclaw-theme", "dark");
        const set = vi.spyOn(container, "setAttribute");
        applyOpenClawTheme(container, docWith({ htmlClass: "dark-theme" }), view());
        expect(set).not.toHaveBeenCalled();
    });

    it("tolerates a missing container", () => {
        expect(() => applyOpenClawTheme(null, document, view())).not.toThrow();
    });
});

describe("observeOpenClawTheme", () => {
    function setup() {
        const callbacks = [];
        const observed = [];
        const disconnect = vi.fn();
        class FakeObserver {
            constructor(callback) {
                callbacks.push(callback);
            }
            observe(target, options) {
                observed.push([target, options]);
            }
            disconnect() {
                disconnect();
            }
        }
        const container = document.createElement("div");
        document.body.appendChild(container);
        return { FakeObserver, callbacks, container, disconnect, observed };
    }

    it("applies once, observes html and body attributes only, and re-applies on a change", () => {
        const { FakeObserver, callbacks, container, observed } = setup();
        let scheme = "dark";
        const flipping = { getComputedStyle: () => ({ colorScheme: scheme, getPropertyValue: () => "" }) };
        const stop = observeOpenClawTheme(container, document, flipping, FakeObserver);

        expect(container.getAttribute("data-openclaw-theme")).toBe("dark");
        expect(callbacks).toHaveLength(1);
        expect(observed.map(([target]) => target)).toEqual([document.documentElement, document.body]);
        for (const [, options] of observed) {
            expect(options.attributes).toBe(true);
            expect(options.childList).toBeFalsy();
            expect(options.subtree).toBeFalsy();
        }

        // The host flips to light: the observer callback re-resolves.
        scheme = "light";
        callbacks[0]([]);
        expect(container.getAttribute("data-openclaw-theme")).toBe("light");
        stop();
    });

    it("stops observing after the disposer and is idempotent", () => {
        const { FakeObserver, container, disconnect } = setup();
        const stop = observeOpenClawTheme(container, document, view(), FakeObserver);
        stop();
        stop();
        expect(disconnect.mock.calls.length).toBeGreaterThanOrEqual(1);
    });

    it("never polls", () => {
        const { FakeObserver, container } = setup();
        const interval = vi.spyOn(globalThis, "setInterval");
        const timeout = vi.spyOn(globalThis, "setTimeout");
        const stop = observeOpenClawTheme(container, document, view(), FakeObserver);
        stop();
        expect(interval).not.toHaveBeenCalled();
        expect(timeout).not.toHaveBeenCalled();
    });
});
