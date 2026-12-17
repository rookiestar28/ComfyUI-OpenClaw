import { beforeEach, describe, expect, it } from "vitest";

import { createFormRow, createCollapsibleSection } from "../../../web/tabs/settings_tab_dom.js";
import { createDisclosureChevron, createLockIcon, setDisclosureState } from "../../../web/openclaw_icons.js";

// Copy changes of the navigation redesign that replace characters by icons: the lock emoji, the disclosure
// triangles. The icons are inline SVG built by DOM calls (no markup string), drawn in the current text colour, and
// they never depend on an icon font the host may not load.

const SVG_NS = "http://www.w3.org/2000/svg";

beforeEach(() => {
    document.body.replaceChildren();
});

describe("lock icon", () => {
    it("is an inline SVG image with the accessible name Locked (env override)", () => {
        const icon = createLockIcon();
        expect(icon.namespaceURI).toBe(SVG_NS);
        expect(icon.tagName.toLowerCase()).toBe("svg");
        expect(icon.getAttribute("role")).toBe("img");
        expect(icon.getAttribute("aria-label")).toBe("Locked (env override)");
        expect(icon.getAttribute("stroke")).toBe("currentColor");
        expect(icon.getAttribute("fill")).toBe("none");
    });

    it("a locked form row keeps the label text and its title and carries the icon instead of the emoji", () => {
        const row = createFormRow("API key", true);
        const label = row.querySelector("label");
        expect(label.title).toBe("Locked (env override)");
        expect(label.textContent).toBe("API key ");
        expect(label.textContent).not.toContain("\u{1F512}");
        expect(label.querySelector('svg[role="img"][aria-label="Locked (env override)"]')).not.toBeNull();
    });

    it("an unlocked form row has neither icon nor title", () => {
        const label = createFormRow("API key", false).querySelector("label");
        expect(label.textContent).toBe("API key");
        expect(label.querySelector("svg")).toBeNull();
        expect(label.title).toBe("");
    });
});

describe("disclosure chevron", () => {
    it("is decorative: hidden from assistive technology, drawn in the text colour", () => {
        for (const expanded of [true, false]) {
            const chevron = createDisclosureChevron(expanded);
            const svg = chevron.querySelector("svg");
            expect(chevron.tagName).toBe("SPAN");
            expect(svg.getAttribute("aria-hidden")).toBe("true");
            expect(svg.getAttribute("stroke")).toBe("currentColor");
            expect(chevron.textContent).toBe("");
        }
    });

    it("takes a size and always carries the data hook the settings code finds it by", () => {
        expect(createDisclosureChevron(true).querySelector("svg").getAttribute("width")).toBe("12");
        expect(createDisclosureChevron(true, 14).querySelector("svg").getAttribute("width")).toBe("14");
        expect(createDisclosureChevron(false).getAttribute("data-disclosure")).toBe("chevron");
    });

    it("draws down when expanded and right when collapsed", () => {
        const down = createDisclosureChevron(true).querySelector("path").getAttribute("d");
        const right = createDisclosureChevron(false).querySelector("path").getAttribute("d");
        expect(down).not.toBe(right);
        expect(down).toBe("m6 9 6 6 6-6");
        expect(right).toBe("m9 6 6 6-6 6");
    });

    it("setDisclosureState swaps the drawing and the header's aria-expanded together", () => {
        const header = document.createElement("div");
        const toggle = createDisclosureChevron(false);
        header.appendChild(toggle);
        setDisclosureState(header, toggle, true);
        expect(header.getAttribute("aria-expanded")).toBe("true");
        expect(toggle.querySelector("path").getAttribute("d")).toBe("m6 9 6 6 6-6");
        setDisclosureState(header, toggle, false);
        expect(header.getAttribute("aria-expanded")).toBe("false");
        expect(toggle.querySelector("path").getAttribute("d")).toBe("m9 6 6 6-6 6");
    });
});

describe("collapsible section (board 05 disclosure)", () => {
    const pathOf = (header) => header.querySelector("path").getAttribute("d");

    it("the clickable part is a button that holds the chevron first and the title, and owns aria-expanded", () => {
        const { container } = createCollapsibleSection("Title", "text", false);
        const header = container.querySelector(".openclaw-collapsible-header");
        expect(header.tagName).toBe("BUTTON");
        expect(header.getAttribute("type")).toBe("button");
        expect(header.getAttribute("aria-expanded")).toBe("false");
        const chevron = header.firstElementChild;
        expect(chevron.tagName).toBe("SPAN");
        expect(chevron.getAttribute("data-disclosure")).toBe("chevron");
        const svg = chevron.querySelector("svg");
        expect(svg.getAttribute("aria-hidden")).toBe("true");
        expect(svg.getAttribute("width")).toBe("14");
        expect(svg.getAttribute("height")).toBe("14");
        expect(header.textContent).toBe("Title");
        expect(container.textContent).not.toMatch(/[\u25BC\u25BA]/);
    });

    it("the help button is a sibling outside the disclosure button, under the same row", () => {
        const { container } = createCollapsibleSection("Title", "text", false);
        const header = container.querySelector(".openclaw-collapsible-header");
        expect(header.querySelector("button")).toBeNull();
        const buttons = container.querySelectorAll("button");
        expect(buttons).toHaveLength(2);
        const help = [...buttons].find((button) => button !== header);
        expect(header.contains(help)).toBe(false);
        expect(help.contains(header)).toBe(false);
        expect(help.parentElement).toBe(header.closest("h4").parentElement);
    });

    it("starts expanded with aria-expanded true when asked", () => {
        const { container, content } = createCollapsibleSection("Title", "text", true);
        const header = container.querySelector(".openclaw-collapsible-header");
        expect(header.getAttribute("aria-expanded")).toBe("true");
        expect(pathOf(header)).toBe("m6 9 6 6 6-6");
        expect(content.style.display).toBe("block");
    });

    it("a click toggles the content, the chevron and aria-expanded together", () => {
        const { container, content } = createCollapsibleSection("Title", "text", false);
        document.body.appendChild(container);
        const header = container.querySelector(".openclaw-collapsible-header");
        expect(content.style.display).toBe("none");
        expect(pathOf(header)).toBe("m9 6 6 6-6 6");
        header.click();
        expect(content.style.display).toBe("block");
        expect(header.getAttribute("aria-expanded")).toBe("true");
        expect(pathOf(header)).toBe("m6 9 6 6 6-6");
        header.click();
        expect(content.style.display).toBe("none");
        expect(header.getAttribute("aria-expanded")).toBe("false");
        expect(pathOf(header)).toBe("m9 6 6 6-6 6");
    });

    it("a click on the help button does not toggle the section", () => {
        const { container, content } = createCollapsibleSection("Title", "text", false);
        document.body.appendChild(container);
        const header = container.querySelector(".openclaw-collapsible-header");
        const help = [...container.querySelectorAll("button")].find((button) => button !== header);
        help.click();
        expect(content.style.display).toBe("none");
        expect(header.getAttribute("aria-expanded")).toBe("false");
    });
});
