import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OpenClawNotificationCenter } from "../../../web/openclaw_notification_center.js";
import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

// The Alerts popover is a second glass surface: a sibling of the capsule on the root, never inside it, anchored under the
// capsule. Its text that sits directly on the glass is the primary or the secondary ink (never the tertiary one); the
// item cards inside it are opaque. The panel and its items have no legacy twin, so only the core sheet is read.

const RULES = parseCssRules(readRepoFile("web/styles/openclaw_core.css"));

function declarationsOf(selector, media = "") {
    const found = RULES.filter((rule) => rule.selector === selector && rule.media === media);
    expect(found.length, `rule ${selector}`).toBeGreaterThan(0);
    const merged = new Map();
    for (const rule of found) for (const [property, value] of rule.declarations) merged.set(property, value);
    return merged;
}

describe("Alerts popover glass (core sheet)", () => {
    it("takes the glass fill, filter (both prefixes) and shadow", () => {
        const panel = declarationsOf(".openclaw-notification-panel");
        expect(panel.get("background")).toBe("var(--openclaw-glass-fill)");
        expect(panel.get("backdrop-filter")).toBe("var(--openclaw-glass-filter)");
        expect(panel.get("-webkit-backdrop-filter")).toBe("var(--openclaw-glass-filter)");
        expect(panel.get("box-shadow")).toBe("var(--openclaw-glass-shadow)");
    });

    it("the text that sits directly on the glass is never the tertiary ink", () => {
        const onGlass = [".openclaw-notification-panel-title", ".openclaw-notification-panel-subtitle", ".openclaw-notification-empty", ".openclaw-notification-close"];
        for (const selector of onGlass) {
            const color = declarationsOf(selector).get("color");
            if (color === undefined) continue; // inherits the sidebar ink
            expect(["var(--openclaw-text-1)", "var(--openclaw-text-2)"], selector).toContain(color);
        }
        expect(declarationsOf(".openclaw-notification-panel-subtitle").get("color")).toBe("var(--openclaw-text-2)");
        expect(declarationsOf(".openclaw-notification-empty").get("color")).toBe("var(--openclaw-text-2)");
    });

    it("nothing inside the popover is glass: the items stay opaque and no other rule filters the backdrop", () => {
        expect(declarationsOf(".openclaw-notification-item").get("background")).toBe("var(--openclaw-surface-2)");
        for (const rule of RULES) {
            if (!/openclaw-notification/.test(rule.selector) || rule.selector.trim() === ".openclaw-notification-panel") continue;
            for (const [property, value] of rule.declarations) {
                expect(property === "backdrop-filter" || property === "-webkit-backdrop-filter", `${rule.selector} { ${property}: ${value} }`).toBe(false);
            }
        }
    });
});

describe("Alerts popover anchored under the capsule", () => {
    let observers;

    function notificationsStub() {
        return { subscribe: (listener) => { listener([]); return () => {}; }, acknowledge() {}, dismiss() {} };
    }

    function defineMetrics(element, metrics) {
        Object.defineProperty(element, "offsetTop", { get: () => metrics.top });
        Object.defineProperty(element, "offsetHeight", { get: () => metrics.height });
    }

    function build({ withTrackOutside = false } = {}) {
        const root = document.createElement("div");
        root.className = "openclaw-sidebar-container";
        const center = new OpenClawNotificationCenter({ notifications: notificationsStub() });
        const chrome = document.createElement("div");
        chrome.className = "openclaw-chrome";
        const header = document.createElement("div");
        header.className = "openclaw-header";
        header.appendChild(center.buildToggle());
        const track = document.createElement("div");
        track.className = "openclaw-tabs";
        const chromeMetrics = { top: 8, height: 156 };
        const trackMetrics = { top: 56, height: 104 };
        defineMetrics(chrome, chromeMetrics);
        defineMetrics(track, trackMetrics);
        chrome.append(header, track);
        root.append(chrome, center.buildPanel());
        document.body.appendChild(root);
        center.render();
        return { center, root, chrome, track, chromeMetrics, trackMetrics, panel: root.querySelector(".openclaw-notification-panel") };
    }

    beforeEach(() => {
        document.body.replaceChildren();
        observers = [];
        vi.stubGlobal("ResizeObserver", class {
            constructor(callback) { this.callback = callback; this.targets = []; this.disconnected = false; observers.push(this); }
            observe(target) { this.targets.push(target); }
            disconnect() { this.disconnected = true; }
        });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("sets the popover top to the bottom of the capsule plus the 8 px margin, not the track's bottom", () => {
        const { center, panel } = build();
        center.toggle();
        expect(panel.hidden).toBe(false);
        // capsule: top 8 + height 156 = 164, plus 8 = 172 (the track alone would give 56 + 104 + 8 = 168)
        expect(panel.style.getPropertyValue("--openclaw-popover-top")).toBe("172px");
    });

    it("the popover is a sibling of the capsule on the root, never inside it", () => {
        const { center, panel, root, chrome } = build();
        center.toggle();
        expect(panel.parentElement).toBe(root);
        expect(chrome.contains(panel)).toBe(false);
    });

    it("follows the capsule while open: observes the root and the capsule, re-anchors, and disconnects on close", () => {
        const { center, panel, root, chrome, chromeMetrics } = build();
        center.toggle();
        expect(observers.length).toBe(1);
        expect(observers[0].targets).toEqual(expect.arrayContaining([root, chrome]));
        chromeMetrics.height = 200;
        observers[0].callback();
        expect(panel.style.getPropertyValue("--openclaw-popover-top")).toBe("216px");
        center.close();
        expect(observers[0].disconnected).toBe(true);
    });

    it("leaves the property unset when neither a capsule nor a track exists", () => {
        const { center, panel, chrome } = build();
        chrome.remove();
        center.toggle();
        expect(panel.style.getPropertyValue("--openclaw-popover-top")).toBe("");
    });
});
