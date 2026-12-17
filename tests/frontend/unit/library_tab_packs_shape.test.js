import { beforeEach, describe, expect, it, vi } from "vitest";

const listPresets = vi.fn();
const getPacks = vi.fn();

vi.mock("../../../web/openclaw_api.js", () => ({
    openclawApi: {
        getCapabilities: vi.fn(async () => ({ ok: false })),
        fetch: vi.fn(async () => ({ ok: false })),
        listPresets: (...args) => listPresets(...args),
        getPacks: (...args) => getPacks(...args),
        getPreset: vi.fn(async () => ({ ok: false })),
        createPreset: vi.fn(async () => ({ ok: false })),
        _path: vi.fn((path) => path),
    },
}));

vi.mock("../../../web/openclaw_tabs.js", () => ({
    tabManager: { tabs: {}, activateTab: vi.fn(), init: vi.fn(), releaseTrack: vi.fn() },
}));

const { LibraryTab } = await import("../../../web/tabs/library_tab.js");

// The Library "Packs" filter against the answers the server really sends. The fetch wrapper hands the parsed body over in
// `data`: GET /packs answers {ok: true, packs: [...]}, GET /presets answers a bare array. An earlier fixture mocked the
// packs answer as a bare array, a shape the server never sends, and so hid an empty Packs filter.

const PRESETS = [
    { id: "p1", name: "Portrait base", category: "prompt" },
    { id: "p2", name: "SDXL 832 x 1216", category: "params" },
];
const PACK_A = { name: "anime-styles", version: "1.2.0", type: "preset", author: "rookie" };
const PACK_B = { name: "sdxl-portrait-flow", version: "0.4.1", type: "template", author: "studio-team" };

const packsBody = (packs) => ({ ok: true, data: { ok: true, packs } });

beforeEach(() => {
    document.body.replaceChildren();
    localStorage.clear();
    listPresets.mockReset();
    getPacks.mockReset();
    listPresets.mockResolvedValue({ ok: true, data: PRESETS });
    getPacks.mockResolvedValue(packsBody([PACK_A, PACK_B]));
    Element.prototype.scrollIntoView = vi.fn();
});

async function renderLibrary() {
    const container = document.createElement("div");
    document.body.appendChild(container);
    LibraryTab.render(container);
    await vi.waitFor(() => expect(container.querySelector("#lib-list .openclaw-list-item")).not.toBeNull());
    return container;
}

const listOf = (container) => container.querySelector("#lib-list");

// Press a filter and wait until the list has left its "Loading..." state.
async function press(container, category) {
    container.querySelector(`#lib-filter-btns button[data-cat="${category}"]`).click();
    await vi.waitFor(() => expect(listOf(container).textContent).not.toContain("Loading"));
}

const itemNames = (container) =>
    [...listOf(container).querySelectorAll(".openclaw-list-item .openclaw-asset-name")].map((node) =>
        node.firstChild.textContent.trim(),
    );

describe("Library Packs filter on the real packs answer", () => {
    it("lists every pack the server returns, in its order, with the fields the item shows", async () => {
        const container = await renderLibrary();
        await press(container, "packs");

        expect(getPacks).toHaveBeenCalledTimes(1);
        expect(itemNames(container)).toEqual(["anime-styles", "sdxl-portrait-flow"]);
        const items = [...listOf(container).querySelectorAll(".openclaw-list-item")];
        const meta = items.map((item) =>
            [...item.querySelectorAll(".openclaw-asset-meta")].map((node) => node.textContent.trim()),
        );
        expect(meta).toEqual([
            ["v1.2.0", "by rookie"],
            ["v0.4.1", "by studio-team"],
        ]);
        expect(items.map((item) => item.querySelector(".openclaw-asset-tag-info").textContent)).toEqual([
            "preset",
            "template",
        ]);
        for (const item of items) {
            const buttons = [...item.querySelectorAll(".openclaw-asset-actions button")];
            expect(buttons.map((button) => button.textContent.trim())).toEqual(["Export", "Uninst"]);
        }
        expect(listOf(container).textContent).not.toContain("No items found.");
    });

    it("shows the empty state for an empty packs array", async () => {
        getPacks.mockResolvedValue(packsBody([]));
        const container = await renderLibrary();
        await press(container, "packs");
        expect(listOf(container).textContent.trim()).toBe("No items found.");
        expect(listOf(container).querySelector(".openclaw-list-item")).toBeNull();
    });

    it.each([
        ["a body without packs", { ok: true }],
        ["a packs value that is not an array", { ok: true, packs: { name: "anime-styles" } }],
        ["a null packs value", { ok: true, packs: null }],
        ["a null body", null],
        ["a text body", "Not JSON"],
    ])("shows the empty state, without throwing, for %s", async (_label, body) => {
        getPacks.mockResolvedValue({ ok: true, data: body });
        const container = await renderLibrary();
        await press(container, "packs");
        expect(listOf(container).textContent.trim()).toBe("No items found.");
    });

    it("does not read the presets contract for packs: a bare array answer shows the empty state", async () => {
        getPacks.mockResolvedValue({ ok: true, data: [PACK_A, PACK_B] });
        const container = await renderLibrary();
        await press(container, "packs");
        expect(listOf(container).textContent.trim()).toBe("No items found.");
    });

    it("draws the real packs around an entry that is not an object, and does not throw", async () => {
        getPacks.mockResolvedValue(packsBody([null, PACK_A, 7, "text", [PACK_B], PACK_B]));
        const container = await renderLibrary();
        await press(container, "packs");
        expect(itemNames(container)).toEqual(["anime-styles", "sdxl-portrait-flow"]);
    });

    it("shows the error of a failed request and no list", async () => {
        getPacks.mockResolvedValue({ ok: false, status: 403, error: "Unauthorized" });
        const container = await renderLibrary();
        await press(container, "packs");
        expect(listOf(container).children.length).toBe(0);
        const box = container.querySelector(".openclaw-error-box");
        expect(box.textContent).toContain("Unauthorized");
        expect(box.style.display).not.toBe("none");
    });

    it("narrows the pack list by name through the search field", async () => {
        const container = await renderLibrary();
        await press(container, "packs");
        const search = container.querySelector("#lib-search");
        search.value = "SDXL";
        search.dispatchEvent(new Event("input"));
        expect(itemNames(container)).toEqual(["sdxl-portrait-flow"]);
        search.value = "no such pack";
        search.dispatchEvent(new Event("input"));
        expect(listOf(container).textContent.trim()).toBe("No items found.");
    });

    it("draws API strings as text and keeps them whole in the action attributes", async () => {
        const hostile = {
            name: 'evil"><img src=x onerror="globalThis.__openclawPackXss=1">',
            version: "1.0'x",
            type: "<b>preset</b>",
            author: 'a"><script>globalThis.__openclawPackXss=2</script>',
        };
        getPacks.mockResolvedValue(packsBody([hostile]));
        const container = await renderLibrary();
        await press(container, "packs");

        expect(listOf(container).querySelector("img, script, b")).toBeNull();
        expect(globalThis.__openclawPackXss).toBeUndefined();
        const item = listOf(container).querySelector(".openclaw-list-item");
        expect(item.querySelector(".openclaw-asset-name").firstChild.textContent.trim()).toBe(hostile.name);
        expect(item.querySelector(".openclaw-asset-tag-info").textContent).toBe(hostile.type);
        for (const button of item.querySelectorAll(".openclaw-asset-actions button")) {
            expect(button.dataset.name).toBe(hostile.name);
            expect(button.dataset.ver).toBe(hostile.version);
            expect([...button.attributes].map((attribute) => attribute.name).sort()).toEqual([
                "class",
                "data-action",
                "data-name",
                "data-ver",
            ]);
        }
    });
});

describe("Library presets filters are unchanged", () => {
    it("draws the presets answer, a bare array, for all, prompt and params", async () => {
        const container = await renderLibrary();
        expect(listPresets).toHaveBeenLastCalledWith(null);
        expect(itemNames(container)).toEqual(["Portrait base", "SDXL 832 x 1216"]);

        listPresets.mockResolvedValue({ ok: true, data: [PRESETS[0]] });
        await press(container, "prompt");
        expect(listPresets).toHaveBeenLastCalledWith("prompt");
        expect(itemNames(container)).toEqual(["Portrait base"]);

        listPresets.mockResolvedValue({ ok: true, data: [PRESETS[1]] });
        await press(container, "params");
        expect(listPresets).toHaveBeenLastCalledWith("params");
        expect(itemNames(container)).toEqual(["SDXL 832 x 1216"]);
        expect(getPacks).not.toHaveBeenCalled();
    });

    it("does not read the packs contract for presets: an object answer shows the empty state", async () => {
        const container = await renderLibrary();
        listPresets.mockResolvedValue({ ok: true, data: { ok: true, packs: [PACK_A] } });
        await press(container, "prompt");
        expect(listOf(container).textContent.trim()).toBe("No items found.");
    });

    it("shows the empty state for an empty presets array", async () => {
        const container = await renderLibrary();
        listPresets.mockResolvedValue({ ok: true, data: [] });
        await press(container, "params");
        expect(listOf(container).textContent.trim()).toBe("No items found.");
    });
});
