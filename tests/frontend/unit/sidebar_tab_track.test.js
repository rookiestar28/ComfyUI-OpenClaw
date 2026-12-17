import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NAV_COLUMNS_PROPERTY, createTabTrackController } from "../../../web/openclaw_tab_track.js";

// The track controller sets one custom property, the column count, from the measured width of the widest key and the
// track's inner width. jsdom has no layout, so widths are defined on the elements and a fake observer stands in for
// the browser's resize observer.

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

function defineWidths(element, { clientWidth, scrollWidth }) {
    if (clientWidth !== undefined) Object.defineProperty(element, "clientWidth", { configurable: true, value: clientWidth });
    if (scrollWidth !== undefined) Object.defineProperty(element, "scrollWidth", { configurable: true, value: scrollWidth });
}

function buildTrack(labelWidths, trackWidth) {
    const track = document.createElement("div");
    track.className = "openclaw-tabs";
    for (const width of labelWidths) {
        const key = document.createElement("div");
        key.className = "openclaw-tab";
        const label = document.createElement("span");
        label.className = "openclaw-tab-label";
        defineWidths(label, { scrollWidth: width });
        key.appendChild(label);
        track.appendChild(key);
    }
    defineWidths(track, { clientWidth: trackWidth });
    document.body.appendChild(track);
    return track;
}

// Track client width = sidebar width minus 2 x (capsule inset 8 + padding 8) = width - 32; the controller removes the
// track's own 4 px padding on both sides (the fallback when the style gives none).
const trackWidthOf = (sidebarWidth) => sidebarWidth - 32;
const TWELVE = [60, 50, 84, 55, 70, 62, 58, 66, 64, 72, 61, 68];

beforeEach(() => {
    FakeResizeObserver.instances = [];
    document.body.replaceChildren();
});

afterEach(() => {
    document.body.replaceChildren();
});

function controllerFor(track, extra = {}) {
    return createTabTrackController(track, { windowRef: { ResizeObserver: FakeResizeObserver, getComputedStyle: window.getComputedStyle.bind(window) }, documentRef: document, ...extra });
}

describe("tab track controller: column count from the measured key width", () => {
    it("uses the widest label: 84 px gives a key width of 122 px", () => {
        const track = buildTrack(TWELVE, trackWidthOf(560));
        const result = controllerFor(track).refresh();
        expect(result.keyWidth).toBe(122);
        expect(result.count).toBe(12);
    });

    it("gives the expected columns at the widths of the layout table", () => {
        const table = [[312, 2], [373, 2], [400, 2], [501, 3], [560, 4], [600, 4], [800, 6]];
        for (const [sidebarWidth, columns] of table) {
            const track = buildTrack(TWELVE, trackWidthOf(sidebarWidth));
            const result = controllerFor(track).refresh();
            expect(result.columns, `columns at ${sidebarWidth}`).toBe(columns);
            expect(track.style.getPropertyValue(NAV_COLUMNS_PROPERTY)).toBe(String(columns));
            track.remove();
        }
    });

    it("spreads 11 and 10 keys over even rows", () => {
        const eleven = buildTrack(TWELVE.slice(0, 11), trackWidthOf(800));
        expect(controllerFor(eleven).refresh().columns).toBe(6);
        const ten = buildTrack(TWELVE.slice(0, 10), trackWidthOf(800));
        expect(controllerFor(ten).refresh().columns).toBe(5);
    });

    it("does not count a hidden key", () => {
        const track = buildTrack(TWELVE, trackWidthOf(560));
        track.children[3].hidden = true;
        track.children[4].style.display = "none";
        expect(controllerFor(track).refresh().count).toBe(10);
    });

    it("measures a key without a label element by its own scroll width", () => {
        const track = document.createElement("div");
        const key = document.createElement("div");
        key.className = "openclaw-tab";
        defineWidths(key, { scrollWidth: 90 });
        track.appendChild(key);
        defineWidths(track, { clientWidth: 500 });
        document.body.appendChild(track);
        expect(controllerFor(track).refresh().keyWidth).toBe(128);
    });

    it("writes the property only when the value changes", () => {
        const track = buildTrack(TWELVE, trackWidthOf(560));
        const setter = vi.spyOn(track.style, "setProperty");
        const controller = controllerFor(track);
        controller.refresh();
        controller.refresh();
        expect(setter).toHaveBeenCalledTimes(1);
        defineWidths(track, { clientWidth: trackWidthOf(800) });
        controller.refresh();
        expect(setter).toHaveBeenCalledTimes(2);
    });

    it("leaves the property alone while the track has no width (not laid out or hidden)", () => {
        const track = buildTrack(TWELVE, 0);
        expect(controllerFor(track).refresh()).toBeNull();
        expect(track.style.getPropertyValue(NAV_COLUMNS_PROPERTY)).toBe("");
    });

    it("answers one column for no keys without throwing", () => {
        const track = buildTrack([], trackWidthOf(560));
        expect(controllerFor(track).refresh().columns).toBe(1);
    });
});

describe("tab track controller: observing", () => {
    it("recomputes when the track is resized", () => {
        const track = buildTrack(TWELVE, trackWidthOf(560));
        controllerFor(track).refresh();
        expect(track.style.getPropertyValue(NAV_COLUMNS_PROPERTY)).toBe("4");
        defineWidths(track, { clientWidth: trackWidthOf(312) });
        FakeResizeObserver.instances[0].callback([]);
        expect(track.style.getPropertyValue(NAV_COLUMNS_PROPERTY)).toBe("2");
    });

    it("observes the track and disconnects on dispose", () => {
        const track = buildTrack(TWELVE, trackWidthOf(560));
        const controller = controllerFor(track);
        expect(FakeResizeObserver.instances[0].targets).toEqual([track]);
        controller.dispose();
        expect(FakeResizeObserver.instances[0].disconnected).toBe(true);
    });

    it("measures again when the fonts finish loading", async () => {
        const track = buildTrack(TWELVE, trackWidthOf(560));
        let resolveReady;
        const ready = new Promise((resolve) => { resolveReady = resolve; });
        const listeners = {};
        const documentRef = { fonts: { ready, addEventListener: (name, fn) => { listeners[name] = fn; }, removeEventListener: vi.fn() } };
        const controller = createTabTrackController(track, { windowRef: { ResizeObserver: FakeResizeObserver, getComputedStyle: window.getComputedStyle.bind(window) }, documentRef });
        controller.refresh();
        const label = track.children[2].querySelector(".openclaw-tab-label");
        defineWidths(label, { scrollWidth: 120 });
        resolveReady();
        await ready;
        await Promise.resolve();
        expect(track.style.getPropertyValue(NAV_COLUMNS_PROPERTY)).toBe("3");
        defineWidths(label, { scrollWidth: 84 });
        listeners.loadingdone();
        expect(track.style.getPropertyValue(NAV_COLUMNS_PROPERTY)).toBe("4");
    });

    it("works without a resize observer or a font API (older hosts)", () => {
        const track = buildTrack(TWELVE, trackWidthOf(560));
        const controller = createTabTrackController(track, { windowRef: { getComputedStyle: window.getComputedStyle.bind(window) }, documentRef: {} });
        expect(controller.refresh().columns).toBe(4);
        expect(() => controller.dispose()).not.toThrow();
    });
});
