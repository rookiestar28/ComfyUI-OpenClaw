import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TabManager } from "../../../web/openclaw_tabs.js";
import { NAV_COLUMNS_PROPERTY } from "../../../web/openclaw_tab_track.js";

// The tab manager owns one track controller per mounted track: it measures after the first render, again whenever a
// tab is registered, and releases the observer when the track is mounted again (ComfyUI may remount extension DOM).

class FakeResizeObserver {
    static instances = [];
    constructor(callback) {
        this.callback = callback;
        this.disconnected = false;
        FakeResizeObserver.instances.push(this);
    }
    observe() {}
    disconnect() { this.disconnected = true; }
}

function mount(trackWidth) {
    const tabsEl = document.createElement("div");
    const contentEl = document.createElement("div");
    Object.defineProperty(tabsEl, "clientWidth", { configurable: true, get: () => trackWidth.value });
    document.body.append(tabsEl, contentEl);
    return { tabsEl, contentEl };
}

function register(manager, id, title, labelWidth) {
    manager.registerTab({ id, title, icon: `openclaw-icon-${id}`, render() {} });
    return labelWidth;
}

beforeEach(() => {
    FakeResizeObserver.instances = [];
    document.body.replaceChildren();
    localStorage.clear();
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("tab manager: track controller wiring", () => {
    it("measures once the tabs are rendered and writes the column count", () => {
        const manager = new TabManager();
        const trackWidth = { value: 528 };
        const { tabsEl, contentEl } = mount(trackWidth);
        for (const id of ["a", "b", "c", "d", "e", "f"]) register(manager, id, `Key ${id}`);
        manager.init(tabsEl, contentEl);
        expect(tabsEl.style.getPropertyValue(NAV_COLUMNS_PROPERTY)).not.toBe("");
    });

    it("measures again when a tab is registered after init", () => {
        const manager = new TabManager();
        const trackWidth = { value: 528 };
        const { tabsEl, contentEl } = mount(trackWidth);
        register(manager, "a", "A");
        manager.init(tabsEl, contentEl);
        const before = tabsEl.style.getPropertyValue(NAV_COLUMNS_PROPERTY);
        for (const id of ["b", "c", "d", "e", "f", "g", "h"]) register(manager, id, `Key ${id}`);
        const after = tabsEl.style.getPropertyValue(NAV_COLUMNS_PROPERTY);
        expect(before).toBe("1");
        expect(Number(after)).toBeGreaterThan(1);
    });

    it("releases the previous observer when the manager is mounted again", () => {
        const manager = new TabManager();
        const first = mount({ value: 528 });
        register(manager, "a", "A");
        manager.init(first.tabsEl, first.contentEl);
        expect(FakeResizeObserver.instances).toHaveLength(1);
        const second = mount({ value: 528 });
        manager.init(second.tabsEl, second.contentEl);
        expect(FakeResizeObserver.instances).toHaveLength(2);
        expect(FakeResizeObserver.instances[0].disconnected).toBe(true);
        expect(FakeResizeObserver.instances[1].disconnected).toBe(false);
    });

    it("does nothing harmful while the track has no width", () => {
        const manager = new TabManager();
        const { tabsEl, contentEl } = mount({ value: 0 });
        register(manager, "a", "A");
        expect(() => manager.init(tabsEl, contentEl)).not.toThrow();
        expect(tabsEl.style.getPropertyValue(NAV_COLUMNS_PROPERTY)).toBe("");
    });
});

describe("tab manager: releasing the track", () => {
    it("releaseTrack disconnects the observer and is safe to repeat", () => {
        const manager = new TabManager();
        const { tabsEl, contentEl } = mount({ value: 528 });
        register(manager, "a", "A");
        manager.init(tabsEl, contentEl);
        manager.releaseTrack();
        manager.releaseTrack();
        expect(FakeResizeObserver.instances[0].disconnected).toBe(true);
        expect(manager.trackController).toBeNull();
    });

    it("a registration after the release does not measure a released track", () => {
        const manager = new TabManager();
        const { tabsEl, contentEl } = mount({ value: 528 });
        register(manager, "a", "A");
        manager.init(tabsEl, contentEl);
        manager.releaseTrack();
        const written = tabsEl.style.getPropertyValue(NAV_COLUMNS_PROPERTY);
        for (const id of ["b", "c", "d", "e", "f", "g", "h"]) register(manager, id, `Key ${id}`);
        expect(tabsEl.style.getPropertyValue(NAV_COLUMNS_PROPERTY)).toBe(written);
    });
});
