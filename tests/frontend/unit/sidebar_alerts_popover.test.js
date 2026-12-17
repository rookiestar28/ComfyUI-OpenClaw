import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OpenClawNotificationCenter } from "../../../web/openclaw_notification_center.js";
import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

// Board 03 frame B: the Alerts panel is a popover that floats under the track and over the page content, so opening it
// never moves the content. The product keeps its own title, subtitle, close button and per-item actions; from the board
// come the container, the item block (surface, radius 10, padding 10, 8 px severity dot) and the button-row rule.
// The panel and its items have no legacy twin (core-only classes), so only the core sheet is read.

const RULES = parseCssRules(readRepoFile("web/styles/openclaw_core.css"));

function declarationsOf(selector, media = "") {
    const found = RULES.filter((rule) => rule.selector === selector && rule.media === media);
    expect(found.length, `rule ${selector}`).toBeGreaterThan(0);
    const merged = new Map();
    for (const rule of found) for (const [property, value] of rule.declarations) merged.set(property, value);
    return merged;
}

describe("Alerts popover rules (core sheet)", () => {
    it("the sidebar root is the positioned ancestor of the popover", () => {
        expect(declarationsOf(".openclaw-sidebar-container").get("position")).toBe("relative");
    });

    it("the panel floats at the right under the track and does not take part in the flow", () => {
        const panel = declarationsOf(".openclaw-notification-panel");
        expect(panel.get("position")).toBe("absolute");
        expect(panel.get("top")).toBe("var(--openclaw-popover-top, 120px)");
        expect(panel.get("right")).toBe("16px");
        // Board 03 :128: 340 wide at the right, with the viewport guard kept for the 312 px host minimum.
        expect(panel.get("width")).toBe("min(340px, calc(100% - 32px))");
        expect(panel.get("box-sizing")).toBe("border-box");
        expect(panel.get("z-index")).toBe("20");
        expect(panel.get("max-height")).toBe("min(420px, calc(100% - 120px))");
        expect(panel.get("overflow-y")).toBe("auto");
        // A display value here would override the hidden attribute and keep the closed panel on screen.
        expect(panel.has("display")).toBe(false);
    });

    it("the panel is a glass surface with a 14 px radius and the glass edge and shadow, not a bordered strip", () => {
        const panel = declarationsOf(".openclaw-notification-panel");
        expect(panel.get("border-radius")).toBe("14px");
        expect(panel.get("background")).toBe("var(--openclaw-glass-fill)");
        expect(panel.get("border")).toBe("0");
        expect(panel.get("box-shadow")).toBe("var(--openclaw-glass-shadow)");
        expect(panel.get("padding")).toBe("12px");
        expect(panel.has("border-bottom")).toBe(false);
    });

    it("the title is 14/600 and the list no longer caps its own height (the panel scrolls)", () => {
        const title = declarationsOf(".openclaw-notification-panel-title");
        expect(title.get("font-size")).toBe("var(--openclaw-font-lg)");
        expect(title.get("font-weight")).toBe("600");
        expect(declarationsOf(".openclaw-notification-list").has("max-height")).toBe(false);
    });

    it("an item is a block on surface 2 with radius 10 and padding 10, without the old side bar", () => {
        const item = declarationsOf(".openclaw-notification-item");
        expect(item.get("border-radius")).toBe("10px");
        expect(item.get("padding")).toBe("10px");
        expect(item.get("background")).toBe("var(--openclaw-surface-2)");
        expect(item.get("border")).toBe("0");
        expect(item.has("border-left")).toBe(false);
        for (const tone of ["error", "warning", "success", "info"]) {
            const bars = RULES.filter(
                (rule) => rule.selector === `.openclaw-notification-${tone}` && rule.declarations.some(([name]) => name.startsWith("border")),
            );
            expect(bars.length, tone).toBe(0);
        }
    });

    it("the source line is the 12/500 title and the message is 11 px", () => {
        const source = declarationsOf(".openclaw-notification-source");
        expect(source.get("font-size")).toBe("var(--openclaw-font-sm)");
        expect(source.get("font-weight")).toBe("500");
        expect(source.get("color")).toBe("var(--openclaw-text-1)");
        expect(declarationsOf(".openclaw-notification-message").get("font-size")).toBe("var(--openclaw-font-xs)");
    });

    it("each item carries an 8 px severity dot in its tone", () => {
        const dot = declarationsOf(".openclaw-notification-source::before");
        expect(dot.get("content")).toBe('""');
        expect(dot.get("display")).toBe("inline-block");
        expect(dot.get("width")).toBe("8px");
        expect(dot.get("height")).toBe("8px");
        expect(dot.get("border-radius")).toBe("50%");
        expect(dot.get("background")).toBe("var(--openclaw-line-strong)");
        for (const tone of ["error", "warning", "success", "info"]) {
            expect(
                declarationsOf(`.openclaw-notification-${tone} .openclaw-notification-source::before`).get("background"),
                tone,
            ).toBe(`var(--openclaw-tone-${tone === "warning" ? "warn" : tone === "success" ? "ok" : tone})`);
        }
    });

    it("the item actions share one row equally at 32 px", () => {
        const actions = declarationsOf(".openclaw-notification-actions");
        expect(actions.get("display")).toBe("grid");
        expect(actions.get("grid-auto-flow")).toBe("column");
        expect(actions.get("grid-auto-columns")).toBe("minmax(0, 1fr)");
        expect(actions.get("flex")).toBe("1 1 100%");
        expect(declarationsOf(".openclaw-notification-actions .openclaw-btn").get("min-height")).toBe("32px");
        expect(declarationsOf(".openclaw-notification-footer").get("flex-wrap")).toBe("wrap");
    });
});

describe("Alerts popover anchor", () => {
    let observers;

    function notificationsStub() {
        return { subscribe: (listener) => { listener([]); return () => {}; }, acknowledge() {}, dismiss() {} };
    }

    function build() {
        const root = document.createElement("div");
        root.className = "openclaw-sidebar-container";
        const center = new OpenClawNotificationCenter({ notifications: notificationsStub() });
        const header = document.createElement("div");
        header.className = "openclaw-header";
        header.appendChild(center.buildToggle());
        const track = document.createElement("div");
        track.className = "openclaw-tabs";
        const metrics = { top: 56, height: 104 };
        Object.defineProperty(track, "offsetTop", { get: () => metrics.top });
        Object.defineProperty(track, "offsetHeight", { get: () => metrics.height });
        root.append(header, center.buildPanel(), track);
        document.body.appendChild(root);
        center.render();
        return { center, root, track, metrics, panel: root.querySelector(".openclaw-notification-panel") };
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

    it("sets the popover top to the bottom of the track plus its 8 px margin when it opens", () => {
        const { center, panel } = build();
        center.toggle();
        expect(panel.hidden).toBe(false);
        expect(panel.style.getPropertyValue("--openclaw-popover-top")).toBe("168px");
    });

    it("moves with the track while the panel is open and stops watching when it closes", () => {
        const { center, panel, track, root, metrics } = build();
        center.toggle();
        expect(observers.length).toBe(1);
        expect(observers[0].targets).toEqual(expect.arrayContaining([root, track]));
        metrics.height = 148;
        observers[0].callback();
        expect(panel.style.getPropertyValue("--openclaw-popover-top")).toBe("212px");
        center.close();
        expect(observers[0].disconnected).toBe(true);
    });

    it("stops watching on dispose and tolerates a host without ResizeObserver", () => {
        const { center } = build();
        center.toggle();
        center.dispose();
        expect(observers[0].disconnected).toBe(true);
        vi.stubGlobal("ResizeObserver", undefined);
        const second = build();
        expect(() => second.center.toggle()).not.toThrow();
        expect(second.panel.style.getPropertyValue("--openclaw-popover-top")).toBe("168px");
    });

    it("leaves the property unset when there is no track to anchor to", () => {
        const { center, panel, track } = build();
        track.remove();
        center.toggle();
        expect(panel.style.getPropertyValue("--openclaw-popover-top")).toBe("");
    });
});
