import { beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "./support/host_api_stub.js";
import { app } from "./support/host_app_stub.js";
import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

vi.mock("../../../web/openclaw_api.js", () => ({
    openclawApi: { _path: (path) => path, fetch: vi.fn(async () => ({ ok: false })) },
}));
vi.mock("../../../web/openclaw_ui.js", () => ({
    openclawUI: { showBanner: vi.fn() },
}));

import { ParameterLabTab } from "../../../web/tabs/parameter_lab_tab.js";

// Board 13, Parameter Lab: the page title with its description, the four actions as a 2 x 2 grid of equal buttons with
// line icons (no emoji, no divider) and the selected one marked by aria-pressed, card heads with a 14/600 title and a
// meta text, Refresh Options at the right, the Values pair side by side, neutral monospace value chips and a plain
// experiment header row ending in the single primary button.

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

function installGraph() {
    const bus = new EventTarget();
    Object.assign(api, {
        addEventListener: bus.addEventListener.bind(bus),
        removeEventListener: bus.removeEventListener.bind(bus),
        dispatchCustomEvent: (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail })),
    });
    app.graph = {
        id: "workflow-a",
        _nodes: [{ id: 10, type: "KSampler", title: "Sampler", widgets: [{ name: "seed", type: "number", value: 1, options: {} }] }],
        serialize() { return { nodes: [], extra: {} }; },
    };
    app.rootGraph = app.graph;
    app.processingQueue = false;
}

function renderLab() {
    const container = document.createElement("div");
    document.body.appendChild(container);
    ParameterLabTab.render(container);
    ParameterLabTab.dimensions = [{ id: "d1", node_id: "10", widget_name: "seed", values: [5, 7], values_str: "", strategy: "grid" }];
    ParameterLabTab.renderDimensions();
    return container;
}

beforeEach(() => {
    document.body.replaceChildren();
    installGraph();
});

describe("Parameter Lab header and actions", () => {
    it("starts with an h2 page title and the description line", () => {
        const wrap = renderLab().querySelector(".openclaw-lab-header > .openclaw-lab-title-wrap");
        expect(wrap.querySelector("h2.openclaw-page-title").textContent).toBe("Parameter Lab");
        expect(wrap.querySelector("h3")).toBeNull();
        expect(wrap.querySelector("p").textContent).toBe("Build bounded sweeps and compare model variants directly from canvas.");
    });

    it("lists the four actions in order, each with a 16 px line icon and its label, and no divider", () => {
        const container = renderLab();
        const actions = container.querySelector(".openclaw-lab-actions");
        expect(actions.querySelector(".openclaw-separator")).toBeNull();
        const buttons = [...actions.querySelectorAll("button")];
        expect(buttons.map((button) => button.id)).toEqual(["lab-history", "lab-compare-models", "lab-add-dim", "lab-generate"]);
        expect(buttons.map((button) => button.querySelector(".openclaw-lab-action-label").textContent.trim())).toEqual(["History", "Compare Models", "+ Dimension", "Generate Plan"]);
        expect(buttons.map((button) => button.title)).toEqual(["View History", "Wizard: Compare Models", "", "" ]);
        for (const button of buttons) {
            const icon = button.querySelector(".openclaw-lab-action-icon");
            expect(icon.textContent, `${button.id} icon holds no text`).toBe("");
            const svg = icon.querySelector("svg[aria-hidden='true']");
            expect(svg, `${button.id} icon`).not.toBeNull();
            expect(svg.getAttribute("width")).toBe("16");
            expect(svg.getAttribute("height")).toBe("16");
            expect(button.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u2696\u2795]/u);
        }
    });

    it("marks the selected action with aria-pressed and the active class, one at a time", () => {
        const container = renderLab();
        const buttons = () => [...container.querySelectorAll(".openclaw-lab-actions button")];
        expect(buttons().map((button) => button.getAttribute("aria-pressed"))).toEqual(["false", "false", "false", "false"]);
        ParameterLabTab.setActiveToolbarButton("lab-compare-models");
        expect(buttons().map((button) => button.getAttribute("aria-pressed"))).toEqual(["false", "true", "false", "false"]);
        expect(buttons().map((button) => button.classList.contains("active"))).toEqual([false, true, false, false]);
        ParameterLabTab.setActiveToolbarButton("lab-generate");
        expect(buttons().map((button) => button.getAttribute("aria-pressed"))).toEqual(["false", "false", "false", "true"]);
        ParameterLabTab.setActiveToolbarButton(null);
        expect(buttons().map((button) => button.getAttribute("aria-pressed"))).toEqual(["false", "false", "false", "false"]);
    });
});

describe("Parameter Lab cards", () => {
    it("gives each card head a card title and a meta text, with no h4", () => {
        const heads = [...renderLab().querySelectorAll(".openclaw-lab-card-head")];
        expect(heads).toHaveLength(2);
        expect(heads.map((head) => head.querySelector("h3.openclaw-card-title").textContent)).toEqual(["Dimensions", "Plan & Results"]);
        expect(heads.map((head) => head.querySelector(".openclaw-lab-meta").textContent)).toEqual(["1 configured", "Live status"]);
        for (const head of heads) expect(head.querySelector("h4")).toBeNull();
    });

    it("draws Refresh Options with a line icon and keeps its hooks", () => {
        const button = renderLab().querySelector(".openclaw-lab-config-toolbar > #lab-refresh-graph");
        expect(button.textContent.trim()).toBe("Refresh Options");
        expect(button.querySelector("svg[aria-hidden='true']")).not.toBeNull();
        expect(button.title).toBe("Refresh from Canvas");
    });

    it("puts the option select and the custom field side by side in the Values group, with the chips below", () => {
        const group = renderLab().querySelector(".dynamic-values");
        const controls = group.querySelector(":scope > .dim-value-controls");
        expect([...controls.children].map((node) => node.tagName)).toEqual(["SELECT", "INPUT"]);
        expect(group.querySelector(":scope > .dim-value-chips")).not.toBeNull();
        expect(group.children[0].tagName).toBe("LABEL");
    });

    it("draws the value chip remove button with a 10 px cross", () => {
        const remove = renderLab().querySelector(".dim-value-chips .chip-rm svg");
        expect(remove.getAttribute("width")).toBe("10");
    });

    it("lays the experiment header out as title, run count and the single primary button", () => {
        const container = renderLab();
        ParameterLabTab.plan = { runs: [{ status: "pending" }, { status: "pending" }], dimensions: [] };
        ParameterLabTab.experimentId = "7f3a9c21aabbccdd";
        ParameterLabTab.renderPlan();
        const header = container.querySelector(".openclaw-lab-plan-header");
        expect(header.getAttribute("style")).toBeNull();
        expect(header.children[0].textContent).toBe("Experiment: 7f3a9c21");
        expect(header.children[1].textContent).toBe("2 Runs");
        expect(header.children[1].classList.contains("openclaw-lab-meta")).toBe(true);
        const run = header.children[2];
        expect(run.id).toBe("lab-run-all");
        expect(run.classList.contains("primary")).toBe(true);
        expect(header.querySelectorAll("button")).toHaveLength(1);
    });
});

for (const { name, prefix, rules } of SHEETS) {
    describe(`Parameter Lab rules (${name} sheet)`, () => {
        const token = (suffix) => `var(--${prefix}-${suffix})`;

        it("the page is padded 16 with 16 between its parts, and the header has no card chrome", () => {
            const container = declarationsOf(rules, `.${prefix}-lab-container`);
            expect(container.get("padding")).toBe("16px");
            expect(container.get("gap")).toBe("16px");
            const header = declarationsOf(rules, `.${prefix}-lab-header`);
            expect(header.get("flex-direction")).toBe("column");
            expect(header.get("gap")).toBe("16px");
            expect(header.get("padding")).toBe("0");
            expect(header.get("background")).toBe("none");
            expect(header.get("box-shadow")).toBe("none");
            expect(declarationsOf(rules, `.${prefix}-lab-main`).get("gap")).toBe("16px");
        });

        it("the title block stacks the title and a 13/18 description in the secondary ink with 4 px between", () => {
            expect(declarationsOf(rules, `.${prefix}-lab-title-wrap`).get("gap")).toBe("4px");
            const description = declarationsOf(rules, `.${prefix}-lab-title-wrap > p`);
            expect(description.get("font-size")).toBe(token("font-md"));
            expect(description.get("line-height")).toBe("18px");
            expect(description.get("color")).toBe(token("text-2"));
        });

        it("the actions are a 2 x 2 grid of equal columns, 8 px apart", () => {
            const actions = declarationsOf(rules, `.${prefix}-lab-actions`);
            expect(actions.get("grid-template-columns")).toBe("repeat(2, minmax(0, 1fr))");
            expect(actions.get("gap")).toBe("8px");
        });

        it("the selected action takes the selected segment face, ring and weight 600", () => {
            const selected = declarationsOf(rules, `.${prefix}-lab-action-btn.active, .${prefix}-lab-action-btn[aria-pressed="true"]`);
            expect(selected.get("background")).toBe(token("seg-face-selected"));
            expect(selected.get("box-shadow")).toBe(token("seg-face-selected-shadow"));
            expect(selected.get("color")).toBe(token("text-1"));
            expect(selected.get("font-weight")).toBe("600");
        });

        it("a card is padded 16 with a 12 px gap; its head has a baseline row, no underline and an 11 px meta", () => {
            const card = declarationsOf(rules, `.${prefix}-lab-card`);
            expect(card.get("padding")).toBe("16px");
            expect(card.get("gap")).toBe("12px");
            const head = declarationsOf(rules, `.${prefix}-lab-card-head`);
            expect(head.has("border-bottom")).toBe(false);
            expect(head.get("padding-bottom")).toBe("0");
            expect(head.get("gap")).toBe("8px");
            const meta = declarationsOf(rules, `.${prefix}-lab-meta`);
            expect(meta.get("font-size")).toBe(token("font-xs"));
            expect(meta.get("line-height")).toBe("14px");
            expect(meta.get("color")).toBe(token("text-2"));
            expect(declarationsOf(rules, `.${prefix}-lab-config, .${prefix}-lab-results`).get("gap")).toBe("12px");
        });

        it("Refresh Options sits at the right of its row in the light blue ink at 32 px", () => {
            const row = declarationsOf(rules, `.${prefix}-lab-config-toolbar`);
            expect(row.get("display")).toBe("flex");
            expect(row.get("justify-content")).toBe("flex-end");
            const button = declarationsOf(rules, `.${prefix}-lab-config-toolbar > .${prefix}-btn`);
            expect(button.get("min-height")).toBe("32px");
            expect(button.get("color")).toBe(token("accent-ink-raised"));
        });

        it("Refresh Options is an inline flex box so its 6 px gap separates the icon from the label", () => {
            const button = declarationsOf(rules, `.${prefix}-lab-config-toolbar > .${prefix}-btn`);
            expect(button.get("display")).toBe("inline-flex");
            expect(button.get("align-items")).toBe("center");
            expect(button.get("gap")).toBe("6px");
        });

        it("the Values group stacks its label, a two-column control pair and the chips", () => {
            const group = declarationsOf(rules, `.${prefix}-lab-dim-row .dynamic-values`);
            expect(group.get("display")).toBe("flex");
            expect(group.get("flex-direction")).toBe("column");
            expect(group.get("gap")).toBe("6px");
            const pair = declarationsOf(rules, `.dim-value-controls`);
            expect(pair.get("display")).toBe("grid");
            expect(pair.get("grid-template-columns")).toBe("repeat(2, minmax(0, 1fr))");
            expect(pair.get("gap")).toBe("8px");
        });

        it("a value chip is 24 px, neutral, monospace and without a dot", () => {
            const chip = declarationsOf(rules, `.dim-value-chips > .${prefix}-chip`);
            expect(chip.get("height")).toBe("24px");
            expect(chip.get("padding")).toBe("0 4px 0 10px");
            expect(chip.get("border-radius")).toBe("12px");
            expect(chip.get("color")).toBe(token("text-1"));
            expect(chip.get("font-family")).toBe(token("font-mono"));
            expect(declarationsOf(rules, `.dim-value-chips > .${prefix}-chip::before`).get("display")).toBe("none");
        });

        it("the experiment header is a plain row: title 13/600, a stretching count and the button", () => {
            const header = declarationsOf(rules, `.${prefix}-lab-plan-header`);
            expect(header.get("gap")).toBe("10px");
            expect(header.get("padding")).toBe("0");
            expect(header.get("background")).toBe("none");
            const title = declarationsOf(rules, `.${prefix}-lab-plan-header > h4`);
            expect(title.get("font-size")).toBe(token("font-md"));
            expect(title.get("font-weight")).toBe("600");
            expect(declarationsOf(rules, `.${prefix}-lab-plan-header > .${prefix}-lab-meta`).get("flex")).toBe("1 1 auto");
        });
    });
}
