import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

vi.mock("../../../web/openclaw_api.js", () => ({
    openclawApi: {
        listPlannerProfiles: vi.fn(async () => ({ ok: false })),
        getCapabilities: vi.fn(async () => ({ ok: false })),
        fetch: vi.fn(async () => ({ ok: false })),
        supportsAssistStreaming: vi.fn(async () => false),
        runPlanner: vi.fn(),
        runPlannerStream: vi.fn(async () => ({ ok: false, error: "unused" })),
        _path: vi.fn((path) => path),
    },
}));

const { PlannerTab } = await import("../../../web/tabs/planner_tab.js");
const { openclawApi } = await import("../../../web/openclaw_api.js");

// Board 04, Planner: two form cards (Generation Goal, Plan Output) with 14/600 card titles, labels above 32 px wells,
// the requirements as a fixed well in regular type, the running state as the raised block of the Refiner (ring, stage and
// elapsed lines, a Running chip, the live preview and a lone Cancel), Plan Generation alone at the right and disabled
// while a request runs (not hidden), and the three outputs as fixed monospace wells.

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
    PlannerTab.render(container);
    return container;
}

beforeEach(() => {
    document.body.replaceChildren();
    globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
});

describe("Planner structure", () => {
    it("holds two form cards with card titles and no underlined section header", () => {
        const container = render();
        const cards = [...container.querySelectorAll(".openclaw-card")];
        expect(cards).toHaveLength(2);
        for (const card of cards) expect(card.classList.contains("openclaw-card-form")).toBe(true);
        expect([...container.querySelectorAll("h3.openclaw-card-title")].map((node) => node.textContent.trim())).toEqual(["Generation Goal", "Plan Output"]);
        expect(container.querySelector(".openclaw-section-header")).toBeNull();
    });

    it("keeps no inline styles except the display the code toggles, and no style element", () => {
        const container = render();
        const styled = [...container.querySelectorAll("[style]")].map((node) => node.id);
        expect(styled.sort()).toEqual(["planner-error", "planner-loading", "planner-results"]);
        expect(container.querySelector("#planner-loading").getAttribute("style")).toBe("display:none");
        expect(container.querySelector("style")).toBeNull();
    });

    it("lays Profile and Style out as a pair of labelled fields", () => {
        const container = render();
        const pair = container.querySelector(".openclaw-grid-2");
        const groups = [...pair.children];
        expect(groups).toHaveLength(2);
        expect(groups.map((group) => group.querySelector("label").textContent)).toEqual(["Profile", "Style / Directives"]);
        expect(groups[0].querySelector("select#planner-profile").classList.contains("openclaw-select")).toBe(true);
        expect(groups[1].querySelector("input#planner-style").getAttribute("placeholder")).toBe("e.g. Cyberpunk, 8k...");
    });

    it("draws Requirements as a fixed well in regular type with the board height", () => {
        const well = render().querySelector("#planner-reqs");
        for (const name of ["openclaw-textarea-fixed", "openclaw-textarea-text", "openclaw-textarea-field"]) {
            expect(well.classList.contains(name), name).toBe(true);
        }
        expect(well.classList.contains("openclaw-textarea-sm")).toBe(false);
        expect(well.getAttribute("placeholder")).toBe("Describe the image...");
    });

    it("lays the running state out as head, label, preview well and a lone Cancel", () => {
        const container = render();
        const block = container.querySelector("#planner-loading");
        expect(block.classList.contains("openclaw-progress-block")).toBe(true);
        const [head, label, preview, actions] = block.children;
        expect(head.classList.contains("openclaw-progress-head")).toBe(true);
        expect(head.children[0].classList.contains("openclaw-progress-ring")).toBe(true);
        const text = head.children[1];
        expect(text.querySelector("#planner-stage").textContent).toBe("Preparing request...");
        expect(text.querySelector("#planner-stage").classList.contains("openclaw-progress-stage")).toBe(true);
        expect(text.querySelector("#planner-elapsed").textContent).toBe("Elapsed: 0s");
        expect(head.children[2].className).toBe("openclaw-chip openclaw-chip-info");
        expect(head.children[2].textContent).toBe("Running");
        expect(label.textContent).toBe("Live Preview (best effort)");
        expect(label.classList.contains("openclaw-progress-label")).toBe(true);
        expect(preview.id).toBe("planner-stream-preview");
        expect(preview.classList.contains("openclaw-stream-preview") && preview.classList.contains("openclaw-textarea-fixed")).toBe(true);
        expect(preview.readOnly).toBe(true);
        expect(actions.classList.contains("openclaw-actions-end")).toBe(true);
        expect(actions.querySelector("#planner-cancel-btn").textContent).toBe("Cancel");
        expect(block.querySelectorAll("[style]")).toHaveLength(0);
    });

    it("puts Plan Generation alone at the right, still primary", () => {
        const container = render();
        const row = container.querySelector("#planner-run-btn").parentElement;
        expect(row.classList.contains("openclaw-actions-end")).toBe(true);
        expect(row.children).toHaveLength(1);
        expect(container.querySelector("#planner-run-btn").className).toBe("openclaw-btn openclaw-btn-primary");
    });

    it("draws the three outputs as fixed read-only monospace wells of the board's heights", () => {
        const container = render();
        const expected = { "planner-out-pos": "openclaw-textarea-out", "planner-out-neg": "openclaw-textarea-out-short", "planner-out-params": "openclaw-textarea-out" };
        for (const [id, sizeClass] of Object.entries(expected)) {
            const well = container.querySelector(`#${id}`);
            expect(well.readOnly, id).toBe(true);
            expect(well.classList.contains("openclaw-textarea-fixed"), `${id} fixed`).toBe(true);
            expect(well.classList.contains(sizeClass), `${id} size`).toBe(true);
            expect(well.classList.contains("openclaw-textarea-md"), `${id} no md`).toBe(false);
            expect(well.classList.contains("openclaw-textarea-text"), `${id} stays monospace`).toBe(false);
            expect(well.getAttribute("style")).toBeNull();
        }
        expect([...container.querySelectorAll("#planner-results label")].map((node) => node.textContent)).toEqual(["Positive", "Negative", "Params (JSON)"]);
    });
});

describe("Planner run state", () => {
    it("disables Plan Generation while a request runs, keeps it visible, and restores it afterwards", async () => {
        let finish;
        openclawApi.runPlanner.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
        const container = render();
        const run = container.querySelector("#planner-run-btn");
        run.click();
        await vi.waitFor(() => expect(container.querySelector("#planner-loading").style.display).not.toBe("none"));
        expect(run.disabled).toBe(true);
        expect(run.style.display).not.toBe("none");
        expect(run.hidden).toBe(false);
        await vi.waitFor(() => expect(typeof finish).toBe("function"));
        finish({ ok: true, data: { positive: "p", negative: "n", params: { steps: 1 } } });
        await vi.waitFor(() => expect(run.disabled).toBe(false));
        expect(container.querySelector("#planner-loading").style.display).toBe("none");
        expect(container.querySelector("#planner-out-pos").value).toBe("p");
        expect(container.querySelector("#planner-results").style.display).toBe("flex");
    });
});

for (const { name, prefix, rules } of SHEETS) {
    describe(`Planner rules (${name} sheet)`, () => {
        it("the sized wells are fixed in height: requirements 96, positive and params 92, negative 56", () => {
            const sizes = { "textarea-field": "96px", "textarea-out": "92px", "textarea-out-short": "56px" };
            for (const [suffix, height] of Object.entries(sizes)) {
                const well = declarationsOf(rules, `.${prefix}-${suffix}`);
                expect(well.get("height"), suffix).toBe(height);
                expect(well.get("min-height"), suffix).toBe(height);
            }
        });

        it("a pair of fields in a form card is two equal columns that may shrink", () => {
            const pair = declarationsOf(rules, `.${prefix}-card-form .${prefix}-grid-2`);
            expect(pair.get("grid-template-columns")).toBe("repeat(2, minmax(0, 1fr))");
        });
    });
}
