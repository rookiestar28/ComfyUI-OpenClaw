import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { literalColorsIn, parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

// The Explorer "Snapshots" view draws the saved snapshot list (board 16). The server answers
// `{ "ok": true, "checkpoints": [meta, ...] }`, newest first; the client reads it through one reader and draws one
// state at a time (list, no snapshots, loading, failed to load) by replacing the view's only child.

const getInventory = vi.fn();
const runPreflight = vi.fn();
const listCheckpoints = vi.fn();
const createCheckpoint = vi.fn();

vi.mock("../../../web/openclaw_api.js", () => ({
    openclawApi: {
        getCapabilities: vi.fn(async () => ({ ok: false })),
        fetch: vi.fn(async () => ({ ok: false })),
        getInventory: (...args) => getInventory(...args),
        runPreflight: (...args) => runPreflight(...args),
        listCheckpoints: (...args) => listCheckpoints(...args),
        createCheckpoint: (...args) => createCheckpoint(...args),
        _path: vi.fn((path) => path),
    },
}));

const { ExplorerTab } = await import("../../../web/tabs/explorer_tab.js");
const { showError } = await import("../../../web/openclaw_utils.js");

const INVENTORY = {
    nodes: ["KSampler", "CLIPTextEncode"],
    models: { checkpoints: ["juggernautXL_v9.safetensors"] },
    snapshot_ts: 1765831267,
    scan_state: "idle",
    stale: false,
};
const REPORT_OK = { ok: true, summary: { missing_nodes: 0, missing_models: 0 }, missing_nodes: [], missing_models: [] };

// Made-up snapshots in the real answer shape: id, name, description, timestamp (epoch seconds, a float), size_bytes
// and node_count. Size and node count are distinctive so a test can prove they are never drawn.
const SNAP_NEW = {
    id: "ck-new",
    name: "SDXL portrait, before the detail LoRA",
    description: "Baseline before trying the detail LoRA at 0.6.",
    timestamp: 1765989667.25,
    size_bytes: 987654,
    node_count: 4242,
};
const SNAP_MID = { id: "ck-mid", name: "Upscale pass 2x", description: "", timestamp: 1765905164, size_bytes: 987655, node_count: 4243 };
const SNAP_OLD = { id: "ck-old", name: "Model test", description: "Kept for comparison.", timestamp: 1765800000, size_bytes: 987656, node_count: 4244 };

const answer = (checkpoints) => ({ ok: true, data: { ok: true, checkpoints } });

function deferred() {
    let resolve;
    const promise = new Promise((done) => {
        resolve = done;
    });
    return { promise, resolve };
}

beforeEach(() => {
    document.body.replaceChildren();
    localStorage.clear();
    for (const mock of [getInventory, runPreflight, listCheckpoints, createCheckpoint]) mock.mockReset();
    getInventory.mockResolvedValue({ ok: true, data: INVENTORY });
    runPreflight.mockResolvedValue({ ok: true, data: REPORT_OK });
    createCheckpoint.mockResolvedValue({ ok: true });
    listCheckpoints.mockResolvedValue(answer([SNAP_NEW, SNAP_MID]));
});

afterEach(() => {
    vi.unstubAllGlobals();
    delete globalThis.__snapshotInjected;
});

async function renderExplorer() {
    const container = document.createElement("div");
    document.body.appendChild(container);
    await ExplorerTab.render(container);
    await vi.waitFor(() => expect(container.querySelector(".openclaw-inv-item")).not.toBeNull());
    return container;
}

const viewOf = (container) => container.querySelector("#explorer-view-snapshots");
const keys = (container) => [...container.querySelectorAll(".openclaw-segmented button")];
const pressSnapshots = (container) => keys(container)[1].click();
const pressInventory = (container) => keys(container)[0].click();
const noteText = (view) => view.querySelector(".openclaw-snapshot-note")?.textContent;

// Presses the Snapshots key and waits until the request is answered (the loading note has been replaced).
async function showSnapshots(container) {
    const view = viewOf(container);
    pressSnapshots(container);
    await vi.waitFor(() => expect(noteText(view)).not.toBe("Loading..."));
    return view;
}

const occurrences = (text, part) => text.split(part).length - 1;
const namesOf = (view) => [...view.querySelectorAll(".openclaw-snapshot-name")].map((node) => node.textContent);

describe("Explorer snapshot list (list state)", () => {
    it("has no child before the first press and does not ask for the list while the Inventory view is shown", async () => {
        const container = await renderExplorer();
        expect(viewOf(container).children).toHaveLength(0);
        expect(listCheckpoints).not.toHaveBeenCalled();
    });

    it("draws one item per snapshot, in the server's order, in a list well", async () => {
        const container = await renderExplorer();
        const view = await showSnapshots(container);
        expect(view.children).toHaveLength(1);
        const list = view.firstElementChild;
        expect(list.tagName).toBe("UL");
        expect(list.classList.contains("openclaw-snapshot-list")).toBe(true);
        expect(list.classList.contains("openclaw-snapshot-note")).toBe(false);
        const items = [...list.children];
        expect(items.map((item) => item.tagName)).toEqual(["LI", "LI"]);
        expect(items.every((item) => item.classList.contains("openclaw-snapshot-item"))).toBe(true);
        expect(namesOf(view)).toEqual([SNAP_NEW.name, SNAP_MID.name]);
        expect(listCheckpoints).toHaveBeenCalledTimes(1);
    });

    it("keeps the order the server sent (the client does not sort)", async () => {
        listCheckpoints.mockResolvedValue(answer([SNAP_OLD, SNAP_NEW, SNAP_MID]));
        const container = await renderExplorer();
        const view = await showSnapshots(container);
        expect(namesOf(view)).toEqual([SNAP_OLD.name, SNAP_NEW.name, SNAP_MID.name]);
    });

    it("gives each item a head row (the name, then the time) and the description below it", async () => {
        const container = await renderExplorer();
        const view = await showSnapshots(container);
        const [first, second] = view.querySelectorAll(".openclaw-snapshot-item");
        const head = first.firstElementChild;
        expect(head.tagName).toBe("DIV");
        expect(head.classList.contains("openclaw-snapshot-head")).toBe(true);
        expect([...head.children].map((node) => node.tagName + "." + node.classList[0])).toEqual([
            "SPAN.openclaw-snapshot-name",
            "TIME.openclaw-snapshot-time",
        ]);
        expect(head.children[0].textContent).toBe(SNAP_NEW.name);
        expect(head.children[1].textContent).toBe(new Date(SNAP_NEW.timestamp * 1000).toLocaleString());
        const description = first.children[1];
        expect(description.tagName).toBe("P");
        expect(description.classList.contains("openclaw-snapshot-desc")).toBe(true);
        expect(description.textContent).toBe(SNAP_NEW.description);
        expect(first.children).toHaveLength(2);
        // An empty description draws no description element.
        expect(second.children).toHaveLength(1);
        expect(second.querySelector(".openclaw-snapshot-desc")).toBeNull();
        expect(second.querySelector("time").textContent).toBe(new Date(SNAP_MID.timestamp * 1000).toLocaleString());
    });

    it("carries the legacy twin of every class it draws", async () => {
        const container = await renderExplorer();
        const view = await showSnapshots(container);
        const drawn = [
            ["ul", "snapshot-list"],
            ["li", "snapshot-item"],
            [".openclaw-snapshot-head", "snapshot-head"],
            [".openclaw-snapshot-name", "snapshot-name"],
            [".openclaw-snapshot-time", "snapshot-time"],
            [".openclaw-snapshot-desc", "snapshot-desc"],
        ];
        for (const [selector, suffix] of drawn) {
            const node = view.querySelector(selector);
            expect(node, selector).not.toBeNull();
            expect(node.classList.contains(`openclaw-${suffix}`), `openclaw-${suffix}`).toBe(true);
            expect(node.classList.contains(`moltbot-${suffix}`), `moltbot-${suffix}`).toBe(true);
        }
    });

    it("does not draw the size or the node count, and sets no inline style", async () => {
        const container = await renderExplorer();
        const view = await showSnapshots(container);
        // The list must be there for the absence below to mean anything.
        expect(view.querySelectorAll("li.openclaw-snapshot-item")).toHaveLength(2);
        for (const hidden of ["987654", "987655", "4242", "4243", "size", "Size", "nodes"]) {
            expect(view.textContent, hidden).not.toContain(hidden);
        }
        expect(view.querySelector("[style]")).toBeNull();
    });

    it("draws items that are not interactive: no key, no focus stop, no role, no handler", async () => {
        const container = await renderExplorer();
        const view = await showSnapshots(container);
        // The list must be there for the absence below to mean anything.
        expect(view.querySelectorAll("li.openclaw-snapshot-item")).toHaveLength(2);
        expect(view.querySelector("button, a, input, select, textarea, [tabindex], [role], [onclick]")).toBeNull();
        const before = view.innerHTML;
        for (const item of view.querySelectorAll(".openclaw-snapshot-item")) {
            expect(item.onclick).toBeNull();
            item.click();
            item.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        }
        expect(view.innerHTML).toBe(before);
        expect(listCheckpoints).toHaveBeenCalledTimes(1);
    });

    it("draws an unnamed snapshot as Untitled Snapshot (empty, blank, missing or not a string)", async () => {
        const unnamed = [
            { ...SNAP_NEW, id: "a", name: "" },
            { ...SNAP_NEW, id: "b", name: "   " },
            { ...SNAP_NEW, id: "c", name: undefined },
            { ...SNAP_NEW, id: "d", name: null },
            { ...SNAP_NEW, id: "e", name: 42 },
        ];
        listCheckpoints.mockResolvedValue(answer(unnamed));
        const container = await renderExplorer();
        const view = await showSnapshots(container);
        expect(namesOf(view)).toEqual(Array(5).fill("Untitled Snapshot"));
    });

    it("draws no description element for a blank or non-string description", async () => {
        const entries = [
            { ...SNAP_NEW, id: "a", description: "   " },
            { ...SNAP_NEW, id: "b", description: undefined },
            { ...SNAP_NEW, id: "c", description: null },
            { ...SNAP_NEW, id: "d", description: 7 },
            { ...SNAP_NEW, id: "e", description: ["x"] },
        ];
        listCheckpoints.mockResolvedValue(answer(entries));
        const container = await renderExplorer();
        const view = await showSnapshots(container);
        expect(view.querySelectorAll(".openclaw-snapshot-item")).toHaveLength(5);
        expect(view.querySelector(".openclaw-snapshot-desc")).toBeNull();
    });

    it("draws an item without a time element when the timestamp gives no valid date", async () => {
        const badStamps = [undefined, null, "1765989667", "x", NaN, Infinity, -Infinity, 1e20, -1e20, true, {}];
        listCheckpoints.mockResolvedValue(answer(badStamps.map((timestamp, index) => ({ ...SNAP_NEW, id: `t${index}`, name: `Item ${index}`, timestamp }))));
        const container = await renderExplorer();
        const view = await showSnapshots(container);
        expect(view.querySelectorAll(".openclaw-snapshot-item")).toHaveLength(badStamps.length);
        expect(view.querySelector("time")).toBeNull();
        expect(view.textContent).not.toContain("Invalid Date");
    });

    it("drops entries that are not records and draws the real ones", async () => {
        listCheckpoints.mockResolvedValue(answer([null, 7, "text", ["x"], undefined, true, SNAP_NEW, SNAP_MID]));
        const container = await renderExplorer();
        const view = await showSnapshots(container);
        expect(namesOf(view)).toEqual([SNAP_NEW.name, SNAP_MID.name]);
    });

    it("draws a hostile name and description as text, never as elements", async () => {
        const hostile = {
            ...SNAP_NEW,
            name: '<img src=x onerror="globalThis.__snapshotInjected = 1">',
            description: "<b>bold</b><script>globalThis.__snapshotInjected = 2</script>",
        };
        listCheckpoints.mockResolvedValue(answer([hostile]));
        const container = await renderExplorer();
        const view = await showSnapshots(container);
        expect(view.querySelector("img, b, script")).toBeNull();
        expect(view.querySelector(".openclaw-snapshot-name").textContent).toBe(hostile.name);
        expect(view.querySelector(".openclaw-snapshot-desc").textContent).toBe(hostile.description);
        expect(globalThis.__snapshotInjected).toBeUndefined();
    });
});

describe("Explorer snapshot list (no snapshots, loading and failed states)", () => {
    it("draws the same well with No snapshots saved. when the list is empty", async () => {
        listCheckpoints.mockResolvedValue(answer([]));
        const container = await renderExplorer();
        const view = await showSnapshots(container);
        expect(view.children).toHaveLength(1);
        const note = view.firstElementChild;
        expect(note.tagName).toBe("DIV");
        expect(note.classList.contains("openclaw-snapshot-list")).toBe(true);
        expect(note.classList.contains("openclaw-snapshot-note")).toBe(true);
        expect(note.classList.contains("moltbot-snapshot-list")).toBe(true);
        expect(note.classList.contains("moltbot-snapshot-note")).toBe(true);
        expect(note.textContent).toBe("No snapshots saved.");
        expect(view.querySelector("ul, li")).toBeNull();
    });

    it.each([
        ["no data", { ok: true }],
        ["null data", { ok: true, data: null }],
        ["an empty object", { ok: true, data: {} }],
        ["a text body", { ok: true, data: "not json" }],
        ["a bare array", { ok: true, data: [SNAP_NEW] }],
        ["checkpoints that is not an array", { ok: true, data: { ok: true, checkpoints: { 0: SNAP_NEW, length: 1 } } }],
        ["checkpoints that is null", { ok: true, data: { ok: true, checkpoints: null } }],
        ["another key only", { ok: true, data: { ok: true, items: [SNAP_NEW], packs: [SNAP_NEW] } }],
    ])("draws the empty note, throws nothing and never stays on Loading... for %s", async (_label, body) => {
        listCheckpoints.mockResolvedValue(body);
        const container = await renderExplorer();
        const view = await showSnapshots(container);
        expect(view.children).toHaveLength(1);
        expect(view.firstElementChild.textContent).toBe("No snapshots saved.");
        expect(view.querySelector("li")).toBeNull();
    });

    it("shows Loading... in the same well, with no item, as soon as the key is pressed", async () => {
        const pending = deferred();
        listCheckpoints.mockReturnValueOnce(pending.promise);
        const container = await renderExplorer();
        const view = viewOf(container);
        pressSnapshots(container);
        expect(view.children).toHaveLength(1);
        expect(view.firstElementChild.classList.contains("openclaw-snapshot-list")).toBe(true);
        expect(view.firstElementChild.classList.contains("openclaw-snapshot-note")).toBe(true);
        expect(view.firstElementChild.textContent).toBe("Loading...");
        expect(view.querySelector("li")).toBeNull();
        pending.resolve(answer([SNAP_NEW]));
        await vi.waitFor(() => expect(view.querySelector("li")).not.toBeNull());
        expect(view.textContent).not.toContain("Loading...");
    });

    it("clears the previous list to Loading... before the next answer arrives", async () => {
        const container = await renderExplorer();
        const view = await showSnapshots(container);
        expect(view.querySelectorAll("li")).toHaveLength(2);
        const pending = deferred();
        listCheckpoints.mockReturnValueOnce(pending.promise);
        pressInventory(container);
        pressSnapshots(container);
        expect(view.children).toHaveLength(1);
        expect(view.querySelector("li")).toBeNull();
        expect(view.firstElementChild.textContent).toBe("Loading...");
        pending.resolve(answer([SNAP_OLD]));
        await vi.waitFor(() => expect(namesOf(view)).toEqual([SNAP_OLD.name]));
    });

    it("replaces the well with the card error banner, as text, when the request fails", async () => {
        listCheckpoints.mockResolvedValue({ ok: false, error: "HTTP 500" });
        const container = await renderExplorer();
        const view = await showSnapshots(container);
        expect(view.children).toHaveLength(1);
        const banner = view.firstElementChild;
        expect(banner.classList.contains("openclaw-error-box")).toBe(true);
        expect(banner.classList.contains("moltbot-error-box")).toBe(true);
        expect(banner.getAttribute("role")).toBe("alert");
        expect([...banner.children].map((node) => node.tagName.toLowerCase())).toEqual(["svg", "span"]);
        expect(banner.children[1].classList.contains("openclaw-error-text")).toBe(true);
        expect(banner.children[1].textContent).toBe("Failed to load snapshots: HTTP 500");
        expect(view.querySelector(".openclaw-snapshot-list, .openclaw-snapshot-note, li")).toBeNull();
        expect(view.textContent).not.toContain("Loading...");
    });

    it.each([
        ["no error", { ok: false }],
        ["an empty error", { ok: false, error: "" }],
        ["an error that is not a string", { ok: false, error: { code: 500 } }],
    ])("names an unknown error when the failed answer carries %s", async (_label, body) => {
        listCheckpoints.mockResolvedValue(body);
        const container = await renderExplorer();
        const view = await showSnapshots(container);
        expect(view.querySelector(".openclaw-error-text").textContent).toBe("Failed to load snapshots: Unknown error");
    });

    it("draws a hostile error as text: no element, no script run", async () => {
        const error = '<img src=x onerror="globalThis.__snapshotInjected = 3"><b>x</b>';
        listCheckpoints.mockResolvedValue({ ok: false, error });
        const container = await renderExplorer();
        const view = await showSnapshots(container);
        expect(view.querySelector("img, b")).toBeNull();
        expect(view.querySelector(".openclaw-error-text").textContent).toBe(`Failed to load snapshots: ${error}`);
        expect(globalThis.__snapshotInjected).toBeUndefined();
    });

    it("builds the banner in the same structure as the card error banner (showError)", async () => {
        const original = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = vi.fn();
        try {
            const probe = document.createElement("div");
            document.body.appendChild(probe);
            showError(probe, "Failed to load snapshots: HTTP 500");
            const reference = probe.querySelector(".openclaw-error-box");

            listCheckpoints.mockResolvedValue({ ok: false, error: "HTTP 500" });
            const container = await renderExplorer();
            const view = await showSnapshots(container);
            const banner = view.firstElementChild;

            const shape = (box) => ({
                classes: [...box.classList].sort(),
                role: box.getAttribute("role"),
                children: [...box.children].map((node) => ({ tag: node.tagName.toLowerCase(), classes: [...node.classList].sort(), svg: node.tagName.toLowerCase() === "svg" ? node.outerHTML : "" })),
                text: box.textContent,
            });
            expect(shape(banner)).toEqual(shape(reference));
        } finally {
            Element.prototype.scrollIntoView = original;
        }
    });

    it("leaves exactly one child in the view after every state, and no remnant of the previous one", async () => {
        const container = await renderExplorer();
        const view = viewOf(container);

        listCheckpoints.mockResolvedValueOnce(answer([SNAP_NEW]));
        await showSnapshots(container);
        expect(view.children).toHaveLength(1);
        expect(view.querySelectorAll("li")).toHaveLength(1);

        listCheckpoints.mockResolvedValueOnce({ ok: false, error: "HTTP 503" });
        await showSnapshots(container);
        expect(view.children).toHaveLength(1);
        expect(view.firstElementChild.classList.contains("openclaw-error-box")).toBe(true);
        expect(view.querySelector("li")).toBeNull();

        listCheckpoints.mockResolvedValueOnce(answer([]));
        await showSnapshots(container);
        expect(view.children).toHaveLength(1);
        expect(view.querySelector(".openclaw-error-box")).toBeNull();
        expect(view.firstElementChild.textContent).toBe("No snapshots saved.");

        listCheckpoints.mockResolvedValueOnce(answer([SNAP_MID]));
        await showSnapshots(container);
        expect(view.children).toHaveLength(1);
        expect(namesOf(view)).toEqual([SNAP_MID.name]);
        expect(view.querySelector(".openclaw-snapshot-note")).toBeNull();
    });
});

describe("Explorer snapshot list (loads leave one copy of each item)", () => {
    it("leaves one copy of each item when the Snapshots key is pressed twice", async () => {
        const container = await renderExplorer();
        const view = await showSnapshots(container);
        await showSnapshots(container);
        expect(listCheckpoints).toHaveBeenCalledTimes(2);
        expect(view.querySelectorAll("li")).toHaveLength(2);
        for (const snapshot of [SNAP_NEW, SNAP_MID]) expect(occurrences(view.textContent, snapshot.name)).toBe(1);
    });

    it("leaves one copy of each item after switching to Inventory and back", async () => {
        const container = await renderExplorer();
        const view = await showSnapshots(container);
        pressInventory(container);
        expect(view.hidden).toBe(true);
        await showSnapshots(container);
        expect(view.hidden).toBe(false);
        expect(view.querySelectorAll("li")).toHaveLength(2);
        for (const snapshot of [SNAP_NEW, SNAP_MID]) expect(occurrences(view.textContent, snapshot.name)).toBe(1);
    });

    it("replaces the first answer with a second, different answer: no stale item remains", async () => {
        const container = await renderExplorer();
        const view = await showSnapshots(container);
        listCheckpoints.mockResolvedValueOnce(answer([SNAP_OLD]));
        await showSnapshots(container);
        expect(namesOf(view)).toEqual([SNAP_OLD.name]);
        expect(view.textContent).not.toContain(SNAP_NEW.name);
        expect(view.textContent).not.toContain(SNAP_MID.name);
    });

    it("leaves the items of the answer that arrived last when an older answer arrives late", async () => {
        const first = deferred();
        const second = deferred();
        listCheckpoints.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        const container = await renderExplorer();
        const view = viewOf(container);
        pressSnapshots(container);
        pressSnapshots(container);
        second.resolve(answer([SNAP_MID]));
        await vi.waitFor(() => expect(namesOf(view)).toEqual([SNAP_MID.name]));
        first.resolve(answer([SNAP_NEW]));
        await vi.waitFor(() => expect(namesOf(view)).toEqual([SNAP_NEW.name]));
        expect(view.children).toHaveLength(1);
        expect(view.querySelectorAll("li")).toHaveLength(1);
    });

    it("reloads the list when Save Snapshot succeeds while the Snapshots view is shown, leaving one copy of each item", async () => {
        vi.stubGlobal("prompt", vi.fn(() => "Fresh Snapshot"));
        const container = await renderExplorer();
        const view = await showSnapshots(container);
        expect(listCheckpoints).toHaveBeenCalledTimes(1);

        container.querySelector("#explorer-workflow").value = '{"3": {"class_type": "KSampler"}}';
        container.querySelector("#explorer-run-btn").click();
        await vi.waitFor(() => expect(container.querySelector(".openclaw-preflight-verdict-row button")).not.toBeNull());

        const fresh = { id: "ck-fresh", name: "Fresh Snapshot", description: "", timestamp: 1765999999, size_bytes: 1, node_count: 1 };
        listCheckpoints.mockResolvedValueOnce(answer([fresh, SNAP_NEW, SNAP_MID]));
        container.querySelector(".openclaw-preflight-verdict-row button").click();
        await vi.waitFor(() => expect(namesOf(view)).toEqual([fresh.name, SNAP_NEW.name, SNAP_MID.name]));
        expect(createCheckpoint).toHaveBeenCalledTimes(1);
        expect(listCheckpoints).toHaveBeenCalledTimes(2);
        expect(view.children).toHaveLength(1);
        for (const name of [fresh.name, SNAP_NEW.name, SNAP_MID.name]) expect(occurrences(view.textContent, name)).toBe(1);
    });

    it("keeps the Inventory view and its list unchanged while the Snapshots view is drawn", async () => {
        const container = await renderExplorer();
        const inventory = container.querySelector("#explorer-view-inventory");
        const before = inventory.innerHTML;
        await showSnapshots(container);
        expect(inventory.hidden).toBe(true);
        expect(inventory.innerHTML).toBe(before);
        expect(inventory.querySelectorAll(".openclaw-inv-item").length).toBeGreaterThan(0);
    });
});

// The sheets are read as text, as the other layout tests do: the board's values are checked in the rules themselves.
const CORE = parseCssRules(readRepoFile("web/styles/openclaw_core.css"));
const LEGACY = parseCssRules(readRepoFile("web/styles/openclaw_legacy_aliases.css"));

function declarationsOf(rules, selector) {
    const found = rules.filter((rule) => rule.selector === selector && rule.media === "");
    expect(found.length, `rule ${selector}`).toBeGreaterThan(0);
    const merged = new Map();
    for (const rule of found) for (const [property, value] of rule.declarations) merged.set(property, value);
    return merged;
}

// Board 16, dark drawn; every colour comes from a token, so the light theme takes the light values of the same tokens.
const SNAPSHOT_RULES = {
    ".openclaw-snapshot-list": {
        "box-sizing": "border-box",
        height: "232px",
        "border-radius": "9px",
        background: "var(--openclaw-well)",
        "box-shadow": "inset 0 0 0 1px var(--openclaw-line-strong)",
        "overflow-y": "auto",
    },
    "ul.openclaw-snapshot-list": {
        margin: "0",
        padding: "2px 12px",
        "list-style": "none",
        display: "flex",
        "flex-direction": "column",
    },
    ".openclaw-snapshot-note": {
        padding: "10px 12px",
        display: "flex",
        "align-items": "center",
        "justify-content": "center",
        "font-size": "var(--openclaw-font-sm)",
        "line-height": "16px",
        color: "var(--openclaw-text-2)",
    },
    ".openclaw-snapshot-item": {
        flex: "none",
        padding: "8px 0",
        display: "flex",
        "flex-direction": "column",
        gap: "2px",
    },
    ".openclaw-snapshot-item + .openclaw-snapshot-item": {
        "border-top": "1px solid var(--openclaw-line)",
    },
    ".openclaw-snapshot-head": {
        display: "flex",
        "align-items": "baseline",
        gap: "12px",
    },
    ".openclaw-snapshot-name": {
        flex: "1",
        "min-width": "0",
        "font-size": "var(--openclaw-font-sm)",
        "line-height": "16px",
        "font-weight": "600",
        color: "var(--openclaw-text-1)",
        "white-space": "nowrap",
        overflow: "hidden",
        "text-overflow": "ellipsis",
    },
    ".openclaw-snapshot-time": {
        flex: "none",
        "font-size": "var(--openclaw-font-xs)",
        "line-height": "14px",
        color: "var(--openclaw-text-2)",
        "white-space": "nowrap",
        "font-variant-numeric": "tabular-nums",
    },
    ".openclaw-snapshot-desc": {
        margin: "0",
        "font-size": "var(--openclaw-font-sm)",
        "line-height": "16px",
        color: "var(--openclaw-text-2)",
        display: "-webkit-box",
        "-webkit-box-orient": "vertical",
        "-webkit-line-clamp": "2",
        "line-clamp": "2",
        overflow: "hidden",
    },
};

describe("Explorer snapshot list (style contract, board 16)", () => {
    it.each(Object.entries(SNAPSHOT_RULES))("the core sheet draws %s as the board does", (selector, expected) => {
        const declarations = declarationsOf(CORE, selector);
        for (const [property, value] of Object.entries(expected)) {
            expect(declarations.get(property), `${selector} { ${property} }`).toBe(value);
        }
    });

    it("uses tokens only: no colour literal in any snapshot rule", () => {
        for (const rule of CORE.filter((entry) => entry.selector.includes("openclaw-snapshot"))) {
            for (const [property, value] of rule.declarations) {
                expect(literalColorsIn(value), `${rule.selector} { ${property} }`).toEqual([]);
            }
        }
    });

    it("gives the items no hover, focus or pressed face and no pointer cursor", () => {
        const snapshotRules = [...CORE, ...LEGACY].filter((rule) => /snapshot-(item|head|name|time|desc|list|note)/.test(rule.selector));
        expect(snapshotRules.length).toBeGreaterThan(0);
        for (const rule of snapshotRules) {
            expect(rule.selector, "interactive pseudo-class").not.toMatch(/:(hover|focus|focus-visible|active)/);
            expect(rule.declarations.map(([property]) => property), `${rule.selector} cursor`).not.toContain("cursor");
        }
    });

    it("mirrors every rule under the moltbot- names with the same declarations", () => {
        for (const [selector, expected] of Object.entries(SNAPSHOT_RULES)) {
            const twin = selector.replace(/openclaw-/g, "moltbot-");
            const declarations = declarationsOf(LEGACY, twin);
            for (const [property, value] of Object.entries(expected)) {
                expect(declarations.get(property), `${twin} { ${property} }`).toBe(value.replace(/--openclaw-/g, "--moltbot-"));
            }
        }
    });
});
