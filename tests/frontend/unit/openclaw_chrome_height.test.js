import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CHROME_HEIGHT_PROPERTY, createChromeHeightController } from "../../../web/openclaw_chrome_height.js";
import { TabManager } from "../../../web/openclaw_tabs.js";

// The capsule holds the title bar and the tab track above the page. The page needs its height to pad the first content
// clear of it, so one small controller measures the capsule and writes ONE custom property on the sidebar root. jsdom has
// no layout: heights are defined on the element and a fake observer stands in for the browser's resize observer.

class FakeResizeObserver {
    static instances = [];
    constructor(callback) {
        this.callback = callback;
        this.targets = [];
        this.disconnected = false;
        FakeResizeObserver.instances.push(this);
    }
    observe(target) { this.targets.push(target); }
    disconnect() { this.disconnected = true; }
}

function defineHeight(element, offsetHeight) {
    Object.defineProperty(element, "offsetHeight", { configurable: true, value: offsetHeight });
}

function build(height) {
    const root = document.createElement("div");
    root.className = "openclaw-sidebar-container";
    const chrome = document.createElement("div");
    chrome.className = "openclaw-chrome";
    const track = document.createElement("div");
    track.className = "openclaw-tabs";
    chrome.appendChild(track);
    root.appendChild(chrome);
    defineHeight(chrome, height);
    document.body.appendChild(root);
    return { root, chrome, track };
}

const windowRefWith = (extra = {}) => ({ ResizeObserver: FakeResizeObserver, getComputedStyle: window.getComputedStyle.bind(window), ...extra });

beforeEach(() => {
    FakeResizeObserver.instances = [];
    document.body.replaceChildren();
});

afterEach(() => {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
});

describe("chrome height controller", () => {
    it("writes the capsule height plus its 8 px top inset on the sidebar root", () => {
        const { root, chrome } = build(92);
        const controller = createChromeHeightController(chrome, { windowRef: windowRefWith() });
        expect(controller.refresh()).toBe(100);
        expect(root.style.getPropertyValue(CHROME_HEIGHT_PROPERTY)).toBe("100px");
        expect(CHROME_HEIGHT_PROPERTY).toBe("--openclaw-chrome-height");
    });

    it("writes only when the value changes", () => {
        const { root, chrome } = build(92);
        const spy = vi.spyOn(root.style, "setProperty");
        const controller = createChromeHeightController(chrome, { windowRef: windowRefWith() });
        controller.refresh();
        controller.refresh();
        expect(spy).toHaveBeenCalledTimes(1);
        defineHeight(chrome, 130);
        controller.refresh();
        expect(spy).toHaveBeenCalledTimes(2);
        expect(root.style.getPropertyValue(CHROME_HEIGHT_PROPERTY)).toBe("138px");
    });

    it("keeps the last value while the capsule is not laid out", () => {
        const { root, chrome } = build(92);
        const controller = createChromeHeightController(chrome, { windowRef: windowRefWith() });
        controller.refresh();
        defineHeight(chrome, 0);
        expect(controller.refresh()).toBeNull();
        expect(root.style.getPropertyValue(CHROME_HEIGHT_PROPERTY)).toBe("100px");
    });

    it("observes the capsule, refreshes when it resizes, and disconnects on dispose", () => {
        const { root, chrome } = build(92);
        const controller = createChromeHeightController(chrome, { windowRef: windowRefWith() });
        expect(FakeResizeObserver.instances).toHaveLength(1);
        expect(FakeResizeObserver.instances[0].targets).toEqual([chrome]);
        defineHeight(chrome, 110);
        FakeResizeObserver.instances[0].callback([]);
        expect(root.style.getPropertyValue(CHROME_HEIGHT_PROPERTY)).toBe("118px");
        controller.dispose();
        expect(FakeResizeObserver.instances[0].disconnected).toBe(true);
    });

    it("still refreshes on demand when the host has no resize observer", () => {
        const { root, chrome } = build(92);
        const controller = createChromeHeightController(chrome, { windowRef: { getComputedStyle: window.getComputedStyle.bind(window) } });
        expect(controller.refresh()).toBe(100);
        expect(root.style.getPropertyValue(CHROME_HEIGHT_PROPERTY)).toBe("100px");
        expect(() => controller.dispose()).not.toThrow();
    });

    it("writes nothing when the capsule has no parent to carry the property", () => {
        const chrome = document.createElement("div");
        defineHeight(chrome, 92);
        const controller = createChromeHeightController(chrome, { windowRef: windowRefWith() });
        expect(controller.refresh()).toBeNull();
    });
});

describe("chrome height controller lifecycle in the tab manager", () => {
    // CRITICAL: ComfyUI may remount the extension DOM. Each mount builds a new capsule, and the previous controller must
    // release its observer, or it keeps measuring a detached node and holds it in memory.
    const liveOnCapsule = (chrome) => FakeResizeObserver.instances.filter((observer) => !observer.disconnected && observer.targets.includes(chrome));

    it("keeps one live observer on the capsule after a re-render and none after teardown", () => {
        vi.stubGlobal("ResizeObserver", FakeResizeObserver);
        const manager = new TabManager();
        const { chrome, track } = build(92);
        const content = document.createElement("div");
        manager.init(track, content);
        expect(liveOnCapsule(chrome)).toHaveLength(1);
        manager.init(track, content);
        expect(liveOnCapsule(chrome)).toHaveLength(1);
        expect(FakeResizeObserver.instances.filter((observer) => observer.targets.includes(chrome))).toHaveLength(2);
        manager.releaseTrack();
        expect(liveOnCapsule(chrome)).toHaveLength(0);
    });

    it("does nothing for a track that is not inside a capsule", () => {
        vi.stubGlobal("ResizeObserver", FakeResizeObserver);
        const manager = new TabManager();
        const track = document.createElement("div");
        document.body.appendChild(track);
        expect(() => manager.init(track, document.createElement("div"))).not.toThrow();
        expect(() => manager.releaseTrack()).not.toThrow();
    });
});
