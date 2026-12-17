import { beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "./support/host_api_stub.js";
import { app } from "./support/host_app_stub.js";

vi.mock("../../../web/openclaw_api.js", () => ({
    openclawApi: { _path: (path) => path, fetch: vi.fn(async () => ({ ok: false })) },
}));
vi.mock("../../../web/openclaw_ui.js", () => ({
    openclawUI: { showBanner: vi.fn() },
}));

import { ParameterLabTab } from "../../../web/tabs/parameter_lab_tab.js";

// Parameter Lab's own controls (the Node, Widget and option selects, the custom value field and the "Refresh Options"
// button) had no rule in either sheet and drew browser defaults. They take the shared select, field and button
// classes, each written with its legacy twin; the dim-* names stay as the hooks the specs select by.

function installGraph() {
    const bus = new EventTarget();
    Object.assign(api, {
        addEventListener: bus.addEventListener.bind(bus),
        removeEventListener: bus.removeEventListener.bind(bus),
        dispatchCustomEvent: (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail })),
    });
    app.graph = {
        id: "workflow-a",
        _nodes: [{
            id: 10,
            type: "KSampler",
            title: "Sampler",
            widgets: [{ name: "seed", type: "number", value: 1, options: {} }],
        }],
        serialize() { return { nodes: [], extra: {} }; },
    };
    app.rootGraph = app.graph;
    app.processingQueue = false;
}

function renderLab() {
    const container = document.createElement("div");
    document.body.appendChild(container);
    ParameterLabTab.render(container);
    ParameterLabTab.dimensions = [{ id: "d1", node_id: "10", widget_name: "seed", values: [], values_str: "", strategy: "grid" }];
    ParameterLabTab.renderDimensions();
    return container;
}

beforeEach(() => {
    document.body.replaceChildren();
    installGraph();
});

describe("parameter lab controls", () => {
    it("the Node and Widget selects take the shared select class with its twin and keep their hooks", () => {
        const container = renderLab();
        for (const hook of ["dim-node-select", "dim-widget-select", "dim-candidate-select"]) {
            const select = container.querySelector(`select.${hook}`);
            expect(select, hook).not.toBeNull();
            expect(select.classList.contains("openclaw-select"), hook).toBe(true);
            expect(select.classList.contains("moltbot-select"), hook).toBe(true);
        }
    });

    it("the custom value field takes the shared field class with its twin and keeps its hook and placeholder", () => {
        const input = renderLab().querySelector("input.dim-manual-input");
        expect(input).not.toBeNull();
        expect(input.placeholder).toBe("Custom val");
        expect(input.classList.contains("openclaw-input")).toBe(true);
        expect(input.classList.contains("moltbot-input")).toBe(true);
    });

    it("Refresh Options takes the shared small button class with its twin and keeps its id, title and hook", () => {
        const button = renderLab().querySelector("#lab-refresh-graph");
        expect(button.title).toBe("Refresh from Canvas");
        expect(button.textContent).toContain("Refresh Options");
        for (const name of ["btn", "btn-sm", "btn-text"]) {
            expect(button.classList.contains(`openclaw-${name}`), name).toBe(true);
            expect(button.classList.contains(`moltbot-${name}`), name).toBe(true);
        }
    });
});
