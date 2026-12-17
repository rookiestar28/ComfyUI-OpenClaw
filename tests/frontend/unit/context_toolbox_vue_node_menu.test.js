import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { app } from "../../../scripts/app.js";
import {
    hostCollectsNodeMenuItems,
    registerContextToolbox,
} from "../../../web/extensions/context_toolbox.js";
import { installVueHostNodeMenu } from "./support/host_node_menu_emulation.js";

// Characterizes the node context menu on the two frontend generations that render the final menu in Vue
// (the prototype wrapper of v1.61.12 to v1.61.22, and the class method with menu hooks of v1.62.2 and
// later). Neither generation installs the warning accessor on getNodeMenuOptions. The model comes from
// support/host_node_menu_emulation.js; no host code runs here.

const { actions, hasComparableWidget } = vi.hoisted(() => ({
    actions: {
        openExplorer: vi.fn(),
        openDoctor: vi.fn(),
        openQueue: vi.fn(),
        openCompare: vi.fn(),
        openSettings: vi.fn(),
    },
    hasComparableWidget: vi.fn(),
}));

vi.mock("../../../web/openclaw_ui.js", () => ({ openclawActions: actions }));
vi.mock("../../../web/openclaw_graph_host.js", () => ({ hasComparableWidget }));

const INSPECT = "\uD83D\uDD0D OpenClaw: Inspect";
const DOCTOR = "\uD83D\uDC89 OpenClaw: Doctor";
const QUEUE = "\u23F3 OpenClaw: Queue Status";
const COMPARE = "\u2696\uFE0F OpenClaw: Compare...";
const SETTINGS = "\u2699\uFE0F OpenClaw: Settings";
const OPENCLAW_LABELS = [INSPECT, DOCTOR, QUEUE, SETTINGS];

const BASE_ITEMS = Object.freeze([{ content: "Properties" }, { content: "Remove" }]);
const NODE = Object.freeze({ type: "CheckpointLoaderSimple" });
const SEPARATOR = "---";

const GENERATIONS = [
    ["the prototype wrapper", "bundle"],
    ["the class method with menu hooks", "current"],
];

let warn;
let logError;
let reportCallbackError;

beforeEach(() => {
    warn = vi.fn();
    logError = vi.fn();
    reportCallbackError = vi.fn();
    globalThis.LGraphCanvas = class LGraphCanvas {};
    app.graph = { id: "graph" };
    hasComparableWidget.mockReturnValue(false);
});

afterEach(async () => {
    // A registration that is still loading its actions must finish before the host it was made on goes away.
    await toolboxSettled();
    delete globalThis.LGraphCanvas;
    delete app.graph;
    delete app.registerExtension;
    delete app.collectNodeMenuItems;
});

function vueHost(generation, extra = {}) {
    return installVueHostNodeMenu({
        app,
        canvasClass: globalThis.LGraphCanvas,
        baseItems: BASE_ITEMS,
        warn,
        generation,
        logError,
        reportCallbackError,
        ...extra,
    });
}

/** The toolbox loads its actions with a dynamic import; wait for the import and for what follows it. */
async function toolboxSettled() {
    await vi.dynamicImportSettled();
    await new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * OpenClaw's real startup shape: its main extension registers the toolbox from inside its own async
 * `setup`, so the host never calls a `setup` of the toolbox itself.
 */
async function bootLikeOpenClaw(host) {
    app.registerExtension({
        name: "OpenClaw",
        async setup() {
            await new Promise((resolve) => setTimeout(resolve, 0));
            registerContextToolbox();
        },
    });
    await host.runSetup();
    await toolboxSettled();
}

const contentOf = (item) => (item === null ? SEPARATOR : item.content);
const labelOf = (projected) => (projected.separator ? SEPARATOR : projected.label);
const openclawEntries = (menu) => menu.filter((item) => item && OPENCLAW_LABELS.includes(item.content));

function chooseByLabel(host, label, event) {
    const projected = host.projectFor(NODE).find((item) => item.label === label);
    expect(projected, `a projected item labelled ${label}`).toBeDefined();
    return host.choose(projected, event);
}

describe.each(GENERATIONS)("context toolbox on a host with %s", (_label, generation) => {
    it("adds its entries once, through the hook, and never assigns the prototype or warns", async () => {
        const host = vueHost(generation);
        await bootLikeOpenClaw(host);
        const menu = host.menuFor(NODE);

        expect(menu.slice(0, BASE_ITEMS.length)).toEqual(BASE_ITEMS);
        expect(menu.slice(BASE_ITEMS.length).map(contentOf)).toEqual([SEPARATOR, INSPECT, DOCTOR, QUEUE, SETTINGS]);
        expect(warn).not.toHaveBeenCalled();
        expect(host.prototypeAssignmentsByExtensions()).toBe(0);
    });

    it("finds its entries between the host's own items, never assuming they are last", async () => {
        const host = vueHost(generation, {
            surround: { before: [{ content: "Core item" }], after: [{ content: "Repair item" }] },
        });
        await bootLikeOpenClaw(host);

        expect(host.menuFor(NODE).map(contentOf)).toEqual([
            "Properties",
            "Remove",
            "Core item",
            SEPARATOR,
            INSPECT,
            DOCTOR,
            QUEUE,
            SETTINGS,
            "Repair item",
        ]);
        expect(host.projectFor(NODE).map(labelOf)).toEqual([
            "Properties",
            "Remove",
            "Core item",
            SEPARATOR,
            INSPECT,
            DOCTOR,
            QUEUE,
            SETTINGS,
            "Repair item",
        ]);
    });

    it("offers Compare between Queue Status and Settings only for a node with a comparable widget", async () => {
        hasComparableWidget.mockReturnValue(true);
        const host = vueHost(generation);
        await bootLikeOpenClaw(host);

        expect(host.projectFor(NODE).map(labelOf)).toEqual([
            "Properties",
            "Remove",
            SEPARATOR,
            INSPECT,
            DOCTOR,
            QUEUE,
            COMPARE,
            SETTINGS,
        ]);
        expect(hasComparableWidget).toHaveBeenCalledWith(app.graph, NODE);
    });

    it("shows its labels as plain text and runs no action while the menu is projected", async () => {
        hasComparableWidget.mockReturnValue(true);
        const host = vueHost(generation);
        await bootLikeOpenClaw(host);

        const projected = host.projectFor(NODE);
        const own = projected.filter((item) => OPENCLAW_LABELS.includes(item.label) || item.label === COMPARE);

        // A label that looked like markup would be reduced to its text and would no longer match.
        expect(own.map((item) => item.label)).toEqual([INSPECT, DOCTOR, QUEUE, COMPARE, SETTINGS]);
        expect(own.every((item) => typeof item.command === "function")).toBe(true);
        for (const action of Object.values(actions)) expect(action).not.toHaveBeenCalled();
    });

    it("runs each action with the same arguments as before when the host chooses the item", async () => {
        hasComparableWidget.mockReturnValue(true);
        const host = vueHost(generation);
        await bootLikeOpenClaw(host);

        for (const label of [INSPECT, DOCTOR, QUEUE, COMPARE, SETTINGS]) chooseByLabel(host, label);

        // The host hands five arguments and a detached receiver to every callback; none of them reaches an action.
        expect(actions.openExplorer).toHaveBeenCalledExactlyOnceWith(NODE.type);
        expect(actions.openDoctor).toHaveBeenCalledExactlyOnceWith();
        expect(actions.openQueue).toHaveBeenCalledExactlyOnceWith("all");
        expect(actions.openCompare).toHaveBeenCalledExactlyOnceWith(NODE);
        expect(actions.openSettings).toHaveBeenCalledExactlyOnceWith();
    });

    it("reads neither its receiver nor its arguments, so every way of calling an entry gives the same result", async () => {
        hasComparableWidget.mockReturnValue(true);
        const host = vueHost(generation);
        await bootLikeOpenClaw(host);
        const entries = host.menuFor(NODE).filter((item) => item && item.callback && item.content !== "Properties");

        for (const entry of entries) Reflect.apply(entry.callback, undefined, []);
        for (const entry of entries) Reflect.apply(entry.callback, null, [entry, { extra: NODE }, new MouseEvent("click"), undefined, NODE]);

        expect(entries.map((entry) => entry.content)).toEqual([INSPECT, DOCTOR, QUEUE, COMPARE, SETTINGS]);
        expect(actions.openExplorer.mock.calls).toEqual([[NODE.type], [NODE.type]]);
        expect(actions.openDoctor.mock.calls).toEqual([[], []]);
        expect(actions.openQueue.mock.calls).toEqual([["all"], ["all"]]);
        expect(actions.openCompare.mock.calls).toEqual([[NODE], [NODE]]);
        expect(actions.openSettings.mock.calls).toEqual([[], []]);
    });

    it("never keeps the menu open, even when an action returns true", async () => {
        const host = vueHost(generation);
        await bootLikeOpenClaw(host);
        for (const action of Object.values(actions)) action.mockReturnValue(true);

        for (const entry of openclawEntries(host.menuFor(NODE))) {
            expect(Reflect.apply(entry.callback, undefined, [])).toBeUndefined();
        }
        for (const label of OPENCLAW_LABELS) {
            expect(chooseByLabel(host, label).keptOpen, label).toBe(false);
        }
    });

    it("answers with an array before and after its actions are available, so projecting never fails", async () => {
        const host = vueHost(generation);
        registerContextToolbox();
        const toolbox = host.extensions.find((extension) => extension.name === "OpenClaw.ContextToolbox");

        expect(toolbox.getNodeMenuItems(NODE)).toEqual([]);
        expect(host.projectFor(NODE).map(labelOf)).toEqual(["Properties", "Remove"]);

        await toolboxSettled();

        expect(Array.isArray(toolbox.getNodeMenuItems(NODE))).toBe(true);
        expect(host.projectFor(NODE).map(labelOf)).toEqual(["Properties", "Remove", SEPARATOR, INSPECT, DOCTOR, QUEUE, SETTINGS]);
    });

    it("neither removes nor is removed by a sibling extension whose hook throws", async () => {
        const host = vueHost(generation);
        app.registerExtension({
            name: "Example.Throwing",
            getNodeMenuItems() {
                throw new Error("hook failed");
            },
        });
        app.registerExtension({ name: "Example.Plain", getNodeMenuItems: () => [{ content: "Plain item", callback() {} }] });
        await bootLikeOpenClaw(host);

        const labels = host.menuFor(NODE).map(contentOf);

        expect(labels.filter((label) => label === "Plain item")).toHaveLength(1);
        expect(labels).toEqual(expect.arrayContaining([INSPECT, DOCTOR, QUEUE, SETTINGS]));
        expect(logError).toHaveBeenCalledTimes(1);
        expect(String(logError.mock.calls[0][0])).toContain("Example.Throwing");
    });

    it("is recognised as a host with the hook through the consumer alone, because no accessor exists", () => {
        const host = vueHost(generation);
        const descriptor = Object.getOwnPropertyDescriptor(globalThis.LGraphCanvas.prototype, "getNodeMenuOptions");

        expect(descriptor?.set).toBeUndefined();
        expect(typeof app.collectNodeMenuItems).toBe("function");
        expect(hostCollectsNodeMenuItems()).toBe(true);
        expect(host.prototypeAssignmentsByExtensions()).toBe(0);

        delete app.collectNodeMenuItems;

        // Negative control: without the consumer there is nothing left to recognise, so the signal is the consumer.
        expect(hostCollectsNodeMenuItems()).toBe(false);
    });
});

describe.each(GENERATIONS)("emulated Vue node menu with %s (negative controls)", (_label, generation) => {
    it("shows a duplicate registration as a duplicate entry", async () => {
        const host = vueHost(generation);
        registerContextToolbox();
        await toolboxSettled();
        registerContextToolbox();
        await toolboxSettled();

        expect(openclawEntries(host.menuFor(NODE)).filter((item) => item.content === INSPECT)).toHaveLength(2);
    });

    it("keeps the menu open when a chosen callback returns true", () => {
        const host = vueHost(generation);
        app.registerExtension({ name: "Example.KeepOpen", getNodeMenuItems: () => [{ content: "Keep open", callback: () => true }] });
        const event = new MouseEvent("click", { cancelable: true });

        const outcome = chooseByLabel(host, "Keep open", event);

        expect(outcome.keptOpen).toBe(true);
        expect(event.defaultPrevented).toBe(true);
    });

    it("hands the callback its five arguments and a detached receiver that carries the item", () => {
        const host = vueHost(generation);
        const seen = [];
        app.registerExtension({
            name: "Example.Probe",
            getNodeMenuItems: () => [
                {
                    content: "Probe",
                    callback: function probe(...args) {
                        seen.push({ receiver: this, args });
                    },
                },
            ],
        });

        chooseByLabel(host, "Probe");

        expect(seen).toHaveLength(1);
        const { receiver, args } = seen[0];
        expect(receiver).toBeInstanceOf(HTMLDivElement);
        expect(receiver.isConnected).toBe(false);
        expect(receiver.value).toBe(args[0]);
        expect(args).toHaveLength(5);
        expect(args[0].content).toBe("Probe");
        expect(args[1]).toEqual({ extra: NODE });
        expect(args[2]).toBeInstanceOf(MouseEvent);
        expect(args[3]).toBeUndefined();
        expect(args[4]).toBe(NODE);
    });

    it("reports a throwing or rejecting callback once and does not throw", async () => {
        const host = vueHost(generation);
        app.registerExtension({
            name: "Example.Failing",
            getNodeMenuItems: () => [
                {
                    content: "Throws",
                    callback() {
                        throw new Error("sync failure");
                    },
                },
                { content: "Rejects", callback: () => Promise.reject(new Error("async failure")) },
            ],
        });

        expect(() => chooseByLabel(host, "Throws")).not.toThrow();
        chooseByLabel(host, "Rejects");
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(reportCallbackError).toHaveBeenCalledTimes(2);
    });

    it("breaks the projection when a hook answers something that is not an array", () => {
        const host = vueHost(generation);
        app.registerExtension({ name: "Example.Broken", getNodeMenuItems: () => undefined });

        expect(() => host.projectFor(NODE)).toThrow(TypeError);
    });

    it("drops every other extension's items, and logs no warning, when an extension replaces the prototype method", async () => {
        const host = vueHost(generation);
        app.registerExtension({
            name: "Example.Patcher",
            setup() {
                const original = globalThis.LGraphCanvas.prototype.getNodeMenuOptions;
                globalThis.LGraphCanvas.prototype.getNodeMenuOptions = function patched() {
                    return original.apply(this, arguments).slice(0, BASE_ITEMS.length);
                };
            },
        });
        app.registerExtension({ name: "Example.Plain", getNodeMenuItems: () => [{ content: "Plain item", callback() {} }] });

        await host.runSetup();

        expect(host.menuFor(NODE).map(contentOf)).toEqual(["Properties", "Remove"]);
        expect(host.prototypeAssignmentsByExtensions()).toBe(1);
        expect(warn).not.toHaveBeenCalled();
    });

    it("still warns, naming the extension, when one replaces the canvas menu method (the accessor works)", async () => {
        const host = vueHost(generation);
        app.registerExtension({
            name: "Example.CanvasPatcher",
            setup() {
                const original = globalThis.LGraphCanvas.prototype.getCanvasMenuOptions;
                globalThis.LGraphCanvas.prototype.getCanvasMenuOptions = function patched() {
                    return original.apply(this, arguments);
                };
            },
        });

        await host.runSetup();

        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0][0])).toContain(
            '[DEPRECATED]%c Monkey-patching getCanvasMenuOptions is deprecated. (Extension: "Example.CanvasPatcher")',
        );
        expect(host.prototypeAssignmentsByExtensions()).toBe(0);
    });
});
