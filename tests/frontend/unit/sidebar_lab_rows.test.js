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

// Board 13 rows: the dimension block (Node and Widget as an equal pair, Values across, chips with a small remove
// button, a 32 px "Remove Dimension" at the top right with a 44 px hit area) and the run row (number, monospace
// summary, status chip, replay icon). Words, titles and hooks are unchanged; the emoji and the letter "x" become line
// icons that keep their accessible names.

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
    ParameterLabTab.dimensions = [
        { id: "d1", node_id: "10", widget_name: "seed", values: ["ddim", "euler"], values_str: "", strategy: "grid" },
    ];
    ParameterLabTab.renderDimensions();
    ParameterLabTab.plan = { runs: [{ seed: 1 }, { seed: 2, status: "completed" }], dimensions: [] };
    ParameterLabTab.experimentId = "7f3a9c2100000000";
    ParameterLabTab.renderPlan();
    return container;
}

beforeEach(() => {
    document.body.replaceChildren();
    installGraph();
});

describe("parameter lab rows", () => {
    it("the replay button keeps its name and class pair and draws a line icon instead of the emoji", () => {
        const buttons = [...renderLab().querySelectorAll("button.replay-run")];
        expect(buttons).toHaveLength(2);
        for (const button of buttons) {
            expect(button.title).toBe("Replay (Apply Values)");
            expect(button.getAttribute("aria-label")).toBe("Replay (Apply Values)");
            expect(button.textContent).toBe("");
            expect(button.querySelector("svg[aria-hidden='true']")).not.toBeNull();
            expect(button.classList.contains("openclaw-btn-icon") && button.classList.contains("moltbot-btn-icon")).toBe(true);
        }
    });

    it("Remove Dimension keeps its title, gains the name and draws a line icon instead of the letter", () => {
        const button = renderLab().querySelector("button.remove-dim");
        expect(button.title).toBe("Remove Dimension");
        expect(button.getAttribute("aria-label")).toBe("Remove Dimension");
        expect(button.textContent).toBe("");
        expect(button.querySelector("svg[aria-hidden='true']")).not.toBeNull();
    });

    it("each value chip keeps its text and index, with a real remove button that works", () => {
        const container = renderLab();
        const chips = [...container.querySelectorAll(".dim-value-chips .openclaw-chip")];
        expect(chips.map((chip) => chip.firstChild.textContent.trim())).toEqual(["ddim", "euler"]);
        const remove = chips[0].querySelector("button.chip-rm");
        expect(remove.type).toBe("button");
        expect(remove.getAttribute("aria-label")).toBe("Remove value");
        expect(remove.dataset.idx).toBe("0");
        expect(remove.querySelector("svg[aria-hidden='true']")).not.toBeNull();
        remove.click();
        expect([...container.querySelectorAll(".dim-value-chips .openclaw-chip")].map((chip) => chip.firstChild.textContent.trim())).toEqual(["euler"]);
    });

    it("run statuses keep their words and tone classes", () => {
        const spans = [...renderLab().querySelectorAll(".run-status")];
        expect(spans.map((span) => span.textContent)).toEqual(["Pending", "completed"]);
        expect(spans[0].classList.contains("pending")).toBe(true);
        expect(spans[1].classList.contains("completed")).toBe(true);
    });
});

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

for (const { name, prefix, rules } of SHEETS) {
    describe(`lab row rules (${name} sheet)`, () => {
        const dim = `.${prefix}-lab-dim-row`;

        it("the dimension block is a surface-2 block with Node and Widget as an equal pair and a 32 px corner", () => {
            const block = declarationsOf(rules, dim);
            expect(block.get("display")).toBe("grid");
            expect(block.get("grid-template-columns")).toBe("minmax(0, 1fr) minmax(0, 1fr) 32px");
            expect(block.get("gap")).toBe("10px 8px");
            expect(block.get("align-items")).toBe("start");
            expect(block.get("padding")).toBe("12px");
            expect(block.get("border-radius")).toBe("10px");
            expect(block.get("background")).toBe(`var(--${prefix}-surface-2)`);
        });

        it("the Values group spans the pair and Remove Dimension sits top right with a 44 px hit area", () => {
            expect(declarationsOf(rules, `${dim} > .${prefix}-form-group.wide`).get("grid-column")).toBe("1 / 3");
            const remove = declarationsOf(rules, `${dim} > .remove-dim`);
            expect(remove.get("grid-column")).toBe("3");
            expect(remove.get("grid-row")).toBe("1");
            expect(remove.get("position")).toBe("relative");
            const hit = declarationsOf(rules, `${dim} > .remove-dim::after`);
            expect(hit.get("content")).toBe('""');
            expect(hit.get("position")).toBe("absolute");
            expect(hit.get("inset")).toBe("-6px");
        });

        it("the dimension labels read in the primary ink on a 16 px line (board :23, :75-:79)", () => {
            const label = declarationsOf(rules, `${dim} .${prefix}-form-group > label`);
            expect(label.get("color")).toBe(`var(--${prefix}-text-1)`);
            expect(label.get("line-height")).toBe("16px");
        });

        it("the chip remove button is 18 px and the chip row wraps with a 6 px gap", () => {
            const rm = declarationsOf(rules, ".chip-rm");
            expect(rm.get("width")).toBe("18px");
            expect(rm.get("height")).toBe("18px");
            expect(rm.get("padding")).toBe("0");
            expect(rm.get("border")).toBe("0");
            expect(rm.get("border-radius")).toBe("9px");
            // Board Parameter Lab :38/:82: a resting 10 % disc; the hover fill below is stronger than it.
            expect(rm.get("background")).toBe(`color-mix(in srgb, var(--${prefix}-text-1) 10%, transparent)`);
            expect(declarationsOf(rules, ".chip-rm:hover", "@media (hover: hover)").get("background")).toBe(`color-mix(in srgb, var(--${prefix}-text-1) 18%, transparent)`);
            expect(rm.get("color")).toBe(`var(--${prefix}-text-2)`);
            const chips = declarationsOf(rules, ".dim-value-chips");
            expect(chips.get("display")).toBe("flex");
            expect(chips.get("flex-wrap")).toBe("wrap");
            expect(chips.get("gap")).toBe("6px");
        });

        it("the run row is number, summary, chip and a 32 px replay column", () => {
            const item = declarationsOf(rules, `.${prefix}-lab-run-item`);
            expect(item.get("grid-template-columns")).toBe("28px minmax(0, 1fr) auto 32px");
            expect(item.get("gap")).toBe("8px");
            expect(item.get("padding")).toBe("6px 6px 6px 12px");
            expect(item.get("border-radius")).toBe("10px");
            expect(item.get("align-items")).toBe("center");
            expect(declarationsOf(rules, ".run-idx").get("font-family")).toBe("inherit");
            for (const selector of [".run-idx", ".run-params"]) {
                const rule = declarationsOf(rules, selector);
                expect(rule.get("font-size"), selector).toBe(`var(--${prefix}-font-xs)`);
                expect(rule.get("line-height"), selector).toBe("14px");
                expect(rule.get("color"), selector).toBe(`var(--${prefix}-text-2)`);
            }
        });

        it("the status chip has a dot and tones Pending neutral, Queued and Running blue", () => {
            const base = declarationsOf(rules, ".run-status");
            expect(base.get("display")).toBe("inline-flex");
            expect(base.get("align-items")).toBe("center");
            expect(base.get("gap")).toBe("5px");
            const dot = declarationsOf(rules, ".run-status::before");
            expect(dot.get("width")).toBe("6px");
            expect(dot.get("height")).toBe("6px");
            expect(dot.get("border-radius")).toBe("3px");
            expect(dot.get("background")).toBe("currentColor");
            expect(rules.filter((rule) => rule.selector.includes(".run-status.pending") && rule.declarations.some(([property]) => property === "color"))).toHaveLength(0);
            for (const state of ["running", "queued"]) {
                const tone = declarationsOf(rules, `.run-status.${state}`);
                expect(tone.get("color"), state).toBe(`var(--${prefix}-tone-info-on-tint)`);
            }
        });
    });
}

describe("lab dimension block in the host layout (core sheet)", () => {
    const coreRules = SHEETS[0].rules;
    const hostRules = coreRules.filter((rule) => rule.selector.includes('[data-openclaw-layout="host"]') && rule.selector.includes("lab-dim-row"));

    it("the host layout keeps the three-column corner placement of the block", () => {
        // The block keeps its 1fr 1fr 32px template in the host layout; no host rule swaps it for an auto-fit flow.
        const reTemplate = hostRules.filter((rule) => rule.declarations.some(([property]) => property === "grid-template-columns"));
        expect(reTemplate.map((rule) => rule.selector)).toEqual([]);
    });

    it("no host rule returns the Values group or Remove Dimension to the flow", () => {
        const reflow = hostRules.filter((rule) => rule.declarations.some(([property]) => property === "grid-column" || property === "grid-row"));
        expect(reflow.map((rule) => rule.selector)).toEqual([]);
    });

    it("no host rule re-templates the run row, so the four-column row of the board stays", () => {
        const runRules = coreRules.filter((rule) => rule.selector.includes('[data-openclaw-layout="host"]') && rule.selector.includes("lab-run-item"));
        const retemplated = runRules.filter((rule) => rule.declarations.some(([property]) => property === "grid-template-columns" || property === "grid-column" || property === "grid-row"));
        expect(retemplated.map((rule) => rule.selector)).toEqual([]);
    });

    it("the narrow media query still returns the placed children to the flow", () => {
        // The rule is a grouped selector, which the scanner keeps whole, so it is found by its tail.
        const narrow = coreRules.filter((rule) => rule.media === "@media (max-width: 820px)" && rule.selector.endsWith(".openclaw-lab-dim-row > .remove-dim"));
        expect(narrow).toHaveLength(1);
        const declared = new Map(narrow[0].declarations);
        expect(declared.get("grid-column")).toBe("auto");
        expect(declared.get("grid-row")).toBe("auto");
    });
});
