import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";
import { VariantsTab } from "../../../web/tabs/variants_tab.js";

// Board 08, Variants: the page title and two form cards (Variants Configuration, Resulting List) with 14/600 card titles;
// Base Parameters as a fixed monospace well; Strategy and Count as two equal columns; Generate Variants JSON alone at the
// right and primary; the card error banner under the section title; Output as a fixed read-only monospace well that is
// taller once it holds the list.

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

function render() {
    const container = document.createElement("div");
    document.body.appendChild(container);
    VariantsTab.render(container);
    return container;
}

beforeEach(() => {
    document.body.replaceChildren();
    Element.prototype.scrollIntoView = vi.fn();
});

describe("Variants structure", () => {
    it("holds two form cards with card titles and no underlined section header", () => {
        const container = render();
        const cards = [...container.querySelectorAll(".openclaw-card")];
        expect(cards).toHaveLength(2);
        for (const card of cards) expect(card.classList.contains("openclaw-card-form")).toBe(true);
        expect([...container.querySelectorAll("h3.openclaw-card-title")].map((node) => node.textContent.trim())).toEqual(["Variants Configuration", "Resulting List"]);
        expect(container.querySelector(".openclaw-section-header")).toBeNull();
    });

    it("keeps the error box directly under the section title and no inline style except its display", () => {
        const container = render();
        const card = container.querySelector(".openclaw-card");
        expect(card.children[0].matches("h3.openclaw-card-title")).toBe(true);
        expect(card.children[1].classList.contains("openclaw-error-box")).toBe(true);
        expect([...container.querySelectorAll("[style]")].map((node) => node.className)).toEqual(["openclaw-error-box"]);
        expect(container.querySelector("style")).toBeNull();
    });

    it("draws Base Parameters as a fixed monospace well and keeps its content", () => {
        const well = render().querySelector("#var-base-params");
        for (const name of ["openclaw-textarea-fixed", "openclaw-textarea-out"]) expect(well.classList.contains(name), name).toBe(true);
        expect(well.classList.contains("openclaw-textarea-md")).toBe(false);
        expect(well.classList.contains("openclaw-textarea-text")).toBe(false);
        expect(well.value).toBe('{"width": 1024, "height": 1024, "seed": 0}');
    });

    it("puts Strategy and Count in one two-column row, both options kept, Count as it was", () => {
        const container = render();
        const pair = container.querySelector(".openclaw-grid-2");
        expect([...pair.children].map((group) => group.querySelector("label").textContent)).toEqual(["Strategy", "Count"]);
        expect([...container.querySelectorAll("#var-strategy option")].map((option) => option.textContent)).toEqual(["Seed Sweep (Count)", "CFG Scale (Range)"]);
        const count = container.querySelector("#var-seed-count");
        expect([count.type, count.value, count.min, count.max]).toEqual(["number", "4", "1", "100"]);
    });

    it("puts Generate Variants JSON alone at the right, still primary", () => {
        const container = render();
        const row = container.querySelector("#var-run-btn").parentElement;
        expect(row.classList.contains("openclaw-actions-end")).toBe(true);
        expect(row.children).toHaveLength(1);
        expect(container.querySelector("#var-run-btn").className).toBe("openclaw-btn openclaw-btn-primary");
    });

    it("draws Output as a labelled, read-only, fixed textbox that is not resizable", () => {
        const container = render();
        const output = container.querySelector("#var-output");
        expect(output.readOnly).toBe(true);
        expect(output.getAttribute("aria-readonly")).toBe("true");
        expect(output.getAttribute("aria-label")).toBe("Output (List of Params)");
        for (const name of ["openclaw-textarea-fixed", "openclaw-textarea-list"]) expect(output.classList.contains(name), name).toBe(true);
        expect(output.classList.contains("openclaw-textarea-lg")).toBe(false);
        expect(output.value).toBe("");
        expect(container.querySelector('label[for="var-output"]').textContent).toBe("Output (List of Params)");
    });
});

describe("Variants behaviour", () => {
    it("generates the seed sweep and marks the well as filled", () => {
        const container = render();
        container.querySelector("#var-run-btn").click();
        const list = JSON.parse(container.querySelector("#var-output").value);
        expect(list.map((entry) => entry.seed)).toEqual([0, 1, 2, 3]);
        expect(container.querySelector("#var-output").classList.contains("is-filled")).toBe(true);
    });

    it("shows the card error banner for bad JSON with the unchanged message, and leaves the well as it was", () => {
        const container = render();
        container.querySelector("#var-base-params").value = '{"width": 1024';
        container.querySelector("#var-run-btn").click();
        const box = container.querySelector(".openclaw-error-box");
        expect(box.getAttribute("role")).toBe("alert");
        // The message keeps its unchanged lead text; the parser's own detail follows it as before.
        expect(box.textContent.startsWith("Base parameters must be valid JSON")).toBe(true);
        expect(box.querySelector(".openclaw-error-text").textContent).toBe(box.textContent);
        expect(box.querySelector("svg")).not.toBeNull();
        expect(container.querySelector("#var-output").value).toBe("");
        expect(container.querySelector("#var-output").classList.contains("is-filled")).toBe(false);
    });

    it("an empty base shows the required message; a good run afterwards clears the banner", () => {
        const container = render();
        container.querySelector("#var-base-params").value = "   ";
        container.querySelector("#var-run-btn").click();
        expect(container.querySelector(".openclaw-error-box").textContent).toBe("Base parameters required");
        container.querySelector("#var-base-params").value = '{"seed": 5}';
        container.querySelector("#var-run-btn").click();
        expect(container.querySelector(".openclaw-error-box").style.display).toBe("none");
        expect(JSON.parse(container.querySelector("#var-output").value)[0].seed).toBe(5);
    });
});

for (const { name, prefix, rules } of SHEETS) {
    describe(`Variants rules (${name} sheet)`, () => {
        it("the list well is a fixed 160 px, 300 px once it holds the list", () => {
            const empty = declarationsOf(rules, `.${prefix}-textarea-list`);
            expect(empty.get("height")).toBe("160px");
            expect(empty.get("min-height")).toBe("160px");
            const filled = declarationsOf(rules, `.${prefix}-textarea-list.is-filled`);
            expect(filled.get("height")).toBe("300px");
            expect(filled.get("min-height")).toBe("300px");
        });
    });
}
