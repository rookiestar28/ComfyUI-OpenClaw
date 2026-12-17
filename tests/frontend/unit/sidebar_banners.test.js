import { beforeEach, describe, expect, it, vi } from "vitest";

import { clearError, showError } from "../../../web/openclaw_utils.js";
import { OpenClawBannerManager } from "../../../web/openclaw_banner_manager.js";
import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

// Board 01 banner, as the plan reads it for the whole sidebar: a red, amber, blue or green tinted block (12 % fill, 28 %
// ring), a 16 px line icon and the message, and where it can be dismissed a 28 px icon button. There are two carriers:
// the shared banner slot under the tab track (severity banners, role alert for error and warning) and the form-tab error
// box inside a card (always an error, role alert, no dismiss). Message texts are unchanged.

const SHEETS = [
    { name: "core", prefix: "openclaw", rules: parseCssRules(readRepoFile("web/styles/openclaw_core.css")) },
    { name: "legacy", prefix: "moltbot", rules: parseCssRules(readRepoFile("web/styles/openclaw_legacy_aliases.css")) },
];

function declarationsOf(rules, selector, media = "") {
    const found = rules.filter((rule) => rule.selector === selector && rule.media === media);
    expect(found.length, `rule ${selector}`).toBeGreaterThan(0);
    const merged = new Map();
    for (const rule of found) for (const [property, value] of rule.declarations) merged.set(property, value);
    return merged;
}

beforeEach(() => {
    document.body.replaceChildren();
    Element.prototype.scrollIntoView = vi.fn();
});

describe("form-tab error box", () => {
    function panel() {
        const container = document.createElement("div");
        container.innerHTML = '<div class="openclaw-panel"><div class="openclaw-error-box" style="display:none"></div></div>';
        document.body.appendChild(container);
        return container;
    }

    it("shows a 16 px alert icon and the message in its own span, with role alert, as a flex row", () => {
        const container = panel();
        showError(container, "Base parameters must be valid JSON");
        const box = container.querySelector(".openclaw-error-box");
        expect(box.getAttribute("role")).toBe("alert");
        expect(box.style.display).toBe("flex");
        expect(box.textContent).toBe("Base parameters must be valid JSON");
        expect(box.children).toHaveLength(2);
        const [icon, text] = box.children;
        expect(icon.tagName.toLowerCase()).toBe("svg");
        expect(icon.getAttribute("aria-hidden")).toBe("true");
        expect(icon.getAttribute("width")).toBe("16");
        expect(text.className).toBe("openclaw-error-text");
    });

    it("replaces the previous message instead of stacking icons, and clears it", () => {
        const container = panel();
        showError(container, "first");
        showError(container, "second");
        const box = container.querySelector(".openclaw-error-box");
        expect(box.querySelectorAll("svg")).toHaveLength(1);
        expect(box.textContent).toBe("second");
        clearError(container);
        expect(box.style.display).toBe("none");
        expect(box.textContent).toBe("");
        expect(box.children).toHaveLength(0);
    });

    it("creates the box with both class names when the page has none", () => {
        const container = document.createElement("div");
        container.innerHTML = '<div class="openclaw-panel"></div>';
        showError(container, "boom");
        const box = container.querySelector(".openclaw-error-box");
        expect(box.classList.contains("moltbot-error-box")).toBe(true);
        expect(box.getAttribute("role")).toBe("alert");
        expect(box.textContent).toBe("boom");
    });
});

describe("shared banner", () => {
    function mount() {
        document.body.innerHTML = '<div class="openclaw-sidebar-container"><div class="openclaw-tabs"></div><div class="openclaw-content"></div></div>';
        const manager = new OpenClawBannerManager({ notifications: { notify: vi.fn() } });
        manager.bind(document.querySelector(".openclaw-sidebar-container"));
        return manager;
    }

    for (const [severity, role] of [["error", "alert"], ["warning", "alert"], ["success", "status"], ["info", "status"]]) {
        it(`a ${severity} banner has a 16 px icon, the message, role ${role} and an icon dismiss button`, () => {
            const manager = mount();
            manager.showBanner({ id: `b-${severity}`, severity, message: `Message ${severity}`, ttl_ms: 0 });
            const banner = document.querySelector(".openclaw-banner");
            expect(banner.getAttribute("role")).toBe(role);
            const [icon, message, close] = banner.children;
            expect(icon.tagName.toLowerCase()).toBe("svg");
            expect(icon.getAttribute("aria-hidden")).toBe("true");
            expect(icon.getAttribute("width")).toBe("16");
            expect(message.tagName).toBe("SPAN");
            expect(message.textContent).toBe(`Message ${severity}`);
            expect(close.tagName).toBe("BUTTON");
            expect(close.className).toBe("openclaw-banner-close");
            expect(close.getAttribute("aria-label")).toBe("Dismiss");
            expect(close.type).toBe("button");
            expect(close.textContent).toBe("");
            expect(close.querySelector("svg[aria-hidden='true']").getAttribute("width")).toBe("14");
            close.click();
            expect(document.querySelector(".openclaw-banner")).toBeNull();
        });
    }

    it("keeps the action button between the message and the dismiss button, and a banner that is not dismissible has none", () => {
        const manager = mount();
        manager.showBanner({ id: "a", severity: "error", message: "Backend disconnected", ttl_ms: 0, action: { label: "Open Jobs", type: "tab", payload: "job-monitor" } });
        const banner = document.querySelector(".openclaw-banner");
        expect([...banner.children].map((node) => node.getAttribute("class") || node.tagName.toLowerCase())).toEqual(["svg", "span", "openclaw-banner-action", "openclaw-banner-close"]);
        manager.showBanner({ id: "b", severity: "error", message: "No close", ttl_ms: 0, dismissible: false });
        expect(document.querySelector(".openclaw-banner-close")).toBeNull();
        expect(document.querySelector(".openclaw-banner").getAttribute("role")).toBe("alert");
    });
});

for (const { name, prefix, rules } of SHEETS) {
    describe(`banner rules (${name} sheet)`, () => {
        const token = (suffix) => `var(--${prefix}-${suffix})`;

        it("the error box is a flex row: 10/12 padding, radius 10, 12/16 text in the primary ink, icon in the error tone", () => {
            const box = declarationsOf(rules, `.${prefix}-error-box`);
            expect(box.get("display")).toBe("flex");
            expect(box.get("flex-direction")).toBe("row");
            expect(box.get("align-items")).toBe("flex-start");
            expect(box.get("gap")).toBe("10px");
            expect(box.get("padding")).toBe("10px 12px");
            expect(box.get("border-radius")).toBe("10px");
            expect(box.get("color")).toBe(token("text-1"));
            expect(box.get("line-height")).toBe("16px");
            expect(declarationsOf(rules, `.${prefix}-error-box > svg`).get("color")).toBe(token("tone-error-on-tint"));
            const text = declarationsOf(rules, `.${prefix}-error-text`);
            expect(text.get("flex")).toBe("1 1 auto");
            expect(text.get("min-width")).toBe("0");
        });

        it("the banner is a rounded block inside the page inset with a top-aligned icon, message and dismiss button", () => {
            const banner = declarationsOf(rules, `.${prefix}-banner`);
            expect(banner.get("padding")).toBe("8px 8px 8px 12px");
            expect(banner.get("margin")).toBe("8px 16px 0");
            expect(banner.get("border")).toBe("0");
            expect(banner.get("border-radius")).toBe("10px");
            expect(banner.get("align-items")).toBe("flex-start");
            expect(banner.get("gap")).toBe("10px");
            expect(banner.get("line-height")).toBe("16px");
            const message = declarationsOf(rules, `.${prefix}-banner > span`);
            expect(message.get("flex")).toBe("1");
            expect(message.get("min-width")).toBe("0");
            for (const [severity, tone] of [["error", "tone-error-on-tint"], ["warning", "tone-warn-on-tint"], ["info", "tone-info-on-tint"], ["success", "tone-ok-on-tint"]]) {
                expect(declarationsOf(rules, `.${prefix}-banner-${severity} > svg:first-child`).get("color"), severity).toBe(token(tone));
            }
        });

        it("the dismiss button is a 28 px icon button pulled into the banner's padding, in the secondary ink", () => {
            const close = declarationsOf(rules, `.${prefix}-banner-close`);
            expect(close.get("width")).toBe("28px");
            expect(close.get("height")).toBe("28px");
            expect(close.get("margin")).toBe("-6px -2px -6px 0");
            expect(close.get("padding")).toBe("0");
            expect(close.get("color")).toBe(token("text-2"));
            expect(close.get("background")).toBe("transparent");
            expect(close.get("opacity")).toBe("1");
        });
    });
}
