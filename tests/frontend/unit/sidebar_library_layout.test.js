import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

const listPresets = vi.fn();
const getPacks = vi.fn();
const getPreset = vi.fn();
const createPreset = vi.fn();

vi.mock("../../../web/openclaw_api.js", () => ({
    openclawApi: {
        getCapabilities: vi.fn(async () => ({ ok: false })),
        fetch: vi.fn(async () => ({ ok: false })),
        listPresets: (...args) => listPresets(...args),
        getPacks: (...args) => getPacks(...args),
        getPreset: (...args) => getPreset(...args),
        createPreset: (...args) => createPreset(...args),
        _path: vi.fn((path) => path),
    },
}));

vi.mock("../../../web/openclaw_tabs.js", () => ({
    tabManager: { tabs: {}, activateTab: vi.fn(), init: vi.fn(), releaseTrack: vi.fn() },
}));

const { LibraryTab } = await import("../../../web/tabs/library_tab.js");

// Board 09, Asset Library: a page title, the search field full width above the filter row, the category filter as a
// segmented switch in a recessed track with "+ New" (or "Import") beside it, the items as surface-2 blocks inside one
// card with a neutral category tag and equal 32 px action buttons (general, destructive, then the primary at the right),
// and the Edit Preset dialog as a panel-scoped popover over a dimmed page.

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

const PRESETS = [
    { id: "p1", name: "Portrait base", category: "prompt" },
    { id: "p2", name: "SDXL 832 x 1216", category: "params" },
    { id: "p3", name: "Studio notes", category: "general" },
];
const PACKS = [
    { name: "anime-styles", version: "1.2.0", type: "preset", author: "rookie" },
    { name: "sdxl-portrait-flow", version: "0.4.1", type: "template", author: "studio-team" },
];

beforeEach(() => {
    document.body.replaceChildren();
    localStorage.clear();
    for (const mock of [listPresets, getPacks, getPreset, createPreset]) mock.mockReset();
    listPresets.mockResolvedValue({ ok: true, data: PRESETS });
    getPacks.mockResolvedValue({ ok: true, data: { ok: true, packs: PACKS } });
    getPreset.mockResolvedValue({ ok: true, data: { ...PRESETS[0], content: { positive: "p" } } });
    Element.prototype.scrollIntoView = vi.fn();
});

async function renderLibrary() {
    const container = document.createElement("div");
    document.body.appendChild(container);
    LibraryTab.render(container);
    await vi.waitFor(() => expect(container.querySelector("#lib-list .openclaw-list-item")).not.toBeNull());
    return container;
}

const texts = (nodes) => Array.from(nodes).map((node) => node.textContent.trim());

describe("Library page structure", () => {
    it("starts with the title, then the error box, the full-width search field and the filter row, then the list card", async () => {
        const container = await renderLibrary();
        const area = container.querySelector(".openclaw-scroll-area");
        expect(area.classList.contains("openclaw-library-page")).toBe(true);
        const kids = [...area.children].filter((node) => !node.hidden);
        expect(kids.map((node) => node.id || node.className.split(" ")[0])).toEqual([
            "openclaw-page-title",
            "openclaw-error-box",
            "lib-search",
            "openclaw-toolbar",
            "lib-list",
        ]);
        const search = container.querySelector("#lib-search");
        expect(search.getAttribute("aria-label")).toBe("Search");
        expect(search.getAttribute("placeholder")).toBe("Search...");
        expect(search.classList.contains("openclaw-input")).toBe(true);
        expect(container.querySelector("#lib-search").closest(".openclaw-input-group")).toBeNull();
        expect(container.querySelector("#lib-pack-upload").hidden).toBe(true);
    });

    it("keeps no inline style except the error box and the closed dialog's display", async () => {
        const container = await renderLibrary();
        expect([...container.querySelectorAll("[style]")].map((node) => node.id || node.className)).toEqual(["openclaw-error-box", "lib-editor-overlay"]);
    });

    it("draws the category filter as a labelled segmented group, All selected, and no green primary", async () => {
        const container = await renderLibrary();
        const group = container.querySelector("#lib-filter-btns");
        expect(group.getAttribute("role")).toBe("group");
        expect(group.getAttribute("aria-label")).toBe("Category");
        expect(group.classList.contains("openclaw-segmented")).toBe(true);
        const buttons = [...group.querySelectorAll("button[data-cat]")];
        expect(buttons.map((button) => button.dataset.cat)).toEqual(["all", "prompt", "params", "packs"]);
        expect(texts(buttons)).toEqual(["All", "Prompts", "Params", "Packs"]);
        expect(buttons.map((button) => button.getAttribute("aria-pressed"))).toEqual(["true", "false", "false", "false"]);
        for (const button of buttons) {
            expect(button.classList.contains("openclaw-segment")).toBe(true);
            expect(button.classList.contains("openclaw-btn-primary")).toBe(false);
            expect(button.getAttribute("style")).toBeNull();
        }
    });

    it("puts + New as a secondary button at the right of the filter row, outside the group", async () => {
        const container = await renderLibrary();
        const row = container.querySelector(".openclaw-filter-row");
        const button = container.querySelector("#lib-new-btn");
        expect(button.parentElement).toBe(row);
        expect(row.lastElementChild).toBe(button);
        expect(button.textContent).toBe("+ New");
        expect(button.className).toBe("openclaw-btn");
        expect(button.getAttribute("style")).toBeNull();
    });

    it("moves the selected segment with the click, keeps one pressed, and the label follows Packs", async () => {
        const container = await renderLibrary();
        const press = async (cat) => {
            container.querySelector(`#lib-filter-btns button[data-cat="${cat}"]`).click();
            await vi.waitFor(() => expect(container.querySelector("#lib-list .openclaw-asset-note, #lib-list .openclaw-list-item")).not.toBeNull());
            return [...container.querySelectorAll("#lib-filter-btns button")].map((button) => button.getAttribute("aria-pressed"));
        };
        expect(await press("prompt")).toEqual(["false", "true", "false", "false"]);
        expect(container.querySelector("#lib-new-btn").textContent).toBe("+ New");
        expect(await press("packs")).toEqual(["false", "false", "false", "true"]);
        expect(container.querySelector("#lib-new-btn").textContent).toBe("Import");
        expect(getPacks).toHaveBeenCalled();
        expect(await press("all")).toEqual(["true", "false", "false", "false"]);
        expect(container.querySelector("#lib-new-btn").textContent).toBe("+ New");
    });
});

describe("Library items", () => {
    it("lists the items as surface blocks directly inside one list card", async () => {
        const container = await renderLibrary();
        const list = container.querySelector("#lib-list");
        expect(list.classList.contains("openclaw-list-card")).toBe(true);
        const items = [...list.children];
        expect(items).toHaveLength(3);
        for (const item of items) {
            expect(item.classList.contains("openclaw-list-item")).toBe(true);
            expect(item.classList.contains("openclaw-asset-item")).toBe(true);
            expect(item.querySelector("[style]")).toBeNull();
            expect(item.getAttribute("style")).toBeNull();
            expect(item.querySelector(".openclaw-badge")).toBeNull();
        }
    });

    it("draws the name and a neutral category tag in one column, then the action row", async () => {
        const container = await renderLibrary();
        const item = container.querySelector("#lib-list .openclaw-list-item");
        expect(item.children).toHaveLength(2);
        const [head, actions] = item.children;
        expect(head.className).toBe("openclaw-asset-head");
        expect(head.querySelector(".openclaw-asset-name").textContent).toBe("Portrait base");
        const tag = head.querySelector(".openclaw-asset-tag");
        expect(tag.textContent).toBe("prompt");
        expect(tag.classList.contains("openclaw-asset-tag-info")).toBe(false);
        expect(actions.classList.contains("openclaw-asset-actions")).toBe(true);
    });

    it("a prompt item offers Edit, Del, Refine and Plan: four equal buttons, only Plan primary, Del danger", async () => {
        const container = await renderLibrary();
        const actions = container.querySelectorAll("#lib-list .openclaw-list-item")[0].querySelector(".openclaw-asset-actions");
        expect(actions.classList.contains("openclaw-asset-actions-4")).toBe(true);
        const buttons = [...actions.children];
        expect(texts(buttons)).toEqual(["Edit", "Del", "Refine", "Plan"]);
        expect(buttons.map((button) => button.dataset.action)).toEqual(["edit", "delete", "apply-refiner", "apply"]);
        expect(buttons.map((button) => button.dataset.id)).toEqual(["p1", "p1", "p1", "p1"]);
        expect(buttons.map((button) => button.classList.contains("openclaw-btn-primary"))).toEqual([false, false, false, true]);
        expect(buttons.map((button) => button.classList.contains("openclaw-btn-danger"))).toEqual([false, true, false, false]);
        for (const button of buttons) expect(button.classList.contains("openclaw-btn-sm"), button.textContent).toBe(false);
    });

    it("a params item offers Edit, Del and Use (three equal buttons); a general item only Edit and Del (a pair, no primary)", async () => {
        const container = await renderLibrary();
        const items = container.querySelectorAll("#lib-list .openclaw-list-item");
        const params = items[1].querySelector(".openclaw-asset-actions");
        expect(params.classList.contains("openclaw-asset-actions-3")).toBe(true);
        expect(texts(params.children)).toEqual(["Edit", "Del", "Use"]);
        expect(params.lastElementChild.classList.contains("openclaw-btn-primary")).toBe(true);
        const general = items[2].querySelector(".openclaw-asset-actions");
        expect(general.classList.contains("openclaw-asset-actions-2")).toBe(true);
        expect(texts(general.children)).toEqual(["Edit", "Del"]);
        expect(general.querySelector(".openclaw-btn-primary")).toBeNull();
        expect(items[2].querySelector(".openclaw-asset-tag").textContent).toBe("general");
    });

    it("draws a pack with its version, a blue type tag, the author, and Export with Uninst as an equal pair", async () => {
        const container = await renderLibrary();
        container.querySelector('#lib-filter-btns button[data-cat="packs"]').click();
        await vi.waitFor(() => expect(container.querySelector("#lib-list .openclaw-asset-tag-info")).not.toBeNull());
        const item = container.querySelector("#lib-list .openclaw-list-item");
        expect(item.querySelector(".openclaw-asset-name").firstChild.textContent.trim()).toBe("anime-styles");
        const meta = [...item.querySelectorAll(".openclaw-asset-meta")].map((node) => node.textContent.trim());
        expect(meta).toEqual(["v1.2.0", "by rookie"]);
        expect(item.querySelector(".openclaw-asset-tag-info").textContent).toBe("preset");
        const actions = item.querySelector(".openclaw-asset-actions");
        expect(actions.classList.contains("openclaw-asset-actions-2")).toBe(true);
        expect(texts(actions.children)).toEqual(["Export", "Uninst"]);
        expect(actions.lastElementChild.classList.contains("openclaw-btn-danger")).toBe(true);
        expect(actions.firstElementChild.dataset).toMatchObject({ action: "export-pack", name: "anime-styles", ver: "1.2.0" });
        expect(item.querySelector("[style]")).toBeNull();
    });

    it("escapes a name that carries markup, in the text and in the data attributes", async () => {
        listPresets.mockResolvedValue({ ok: true, data: [{ id: 'x"><img src=x>', name: "<b>bold</b>", category: "prompt" }] });
        const container = await renderLibrary();
        const item = container.querySelector("#lib-list .openclaw-list-item");
        expect(item.querySelector(".openclaw-asset-name").textContent).toBe("<b>bold</b>");
        expect(item.querySelector("img")).toBeNull();
        expect(item.querySelector("button").dataset.id).toBe('x"><img src=x>');
    });

    it("shows Loading... and No items found. as centred notes inside the card, not as dashed boxes", async () => {
        let release;
        listPresets.mockReturnValue(new Promise((resolve) => { release = resolve; }));
        const container = document.createElement("div");
        document.body.appendChild(container);
        LibraryTab.render(container);
        const loading = container.querySelector("#lib-list .openclaw-asset-note");
        expect(loading.textContent).toBe("Loading...");
        expect(loading.getAttribute("style")).toBeNull();
        release({ ok: true, data: PRESETS });
        await vi.waitFor(() => expect(container.querySelector("#lib-list .openclaw-list-item")).not.toBeNull());
        container.querySelector("#lib-search").value = "zzz";
        container.querySelector("#lib-search").dispatchEvent(new Event("input"));
        const empty = container.querySelector("#lib-list .openclaw-asset-note");
        expect(empty.textContent).toBe("No items found.");
        expect(container.querySelector("#lib-list .openclaw-empty-state")).toBeNull();
    });

    it("shows the card error banner when the list cannot be loaded, and leaves the list card empty", async () => {
        listPresets.mockResolvedValue({ ok: false, error: "preset_list_failed" });
        const container = document.createElement("div");
        document.body.appendChild(container);
        LibraryTab.render(container);
        await vi.waitFor(() => expect(container.querySelector(".openclaw-error-box").textContent).toBe("preset_list_failed"));
        expect(container.querySelector(".openclaw-error-box").getAttribute("role")).toBe("alert");
        expect(container.querySelector("#lib-list").children).toHaveLength(0);
    });
});

describe("Edit Preset dialog", () => {
    it("is a labelled modal dialog inside the page, closed at first", async () => {
        const container = await renderLibrary();
        const overlay = container.querySelector("#lib-editor-overlay");
        expect(overlay.classList.contains("openclaw-dialog-scrim")).toBe(true);
        expect(overlay.style.display).toBe("none");
        const dialog = overlay.querySelector("#lib-editor");
        expect(dialog.getAttribute("role")).toBe("dialog");
        expect(dialog.getAttribute("aria-modal")).toBe("true");
        expect(dialog.getAttribute("aria-labelledby")).toBe("lib-editor-title");
        expect(dialog.classList.contains("openclaw-dialog")).toBe(true);
        expect(dialog.classList.contains("openclaw-modal")).toBe(false);
        expect(dialog.querySelector("#lib-editor-title").className).toBe("openclaw-dialog-title");
        expect(dialog.querySelector("br")).toBeNull();
        expect(overlay.closest(".openclaw-modal-overlay")).toBeNull();
    });

    it("labels Name, Category and Content (JSON) with real labels and draws Content as a fixed monospace well", async () => {
        const container = await renderLibrary();
        const dialog = container.querySelector("#lib-editor");
        for (const [id, text] of [["lib-edit-name", "Name"], ["lib-edit-cat", "Category"], ["lib-edit-params-json", "Content (JSON)"]]) {
            expect(dialog.querySelector(`label[for="${id}"]`).textContent, id).toBe(text);
        }
        expect(texts(dialog.querySelectorAll("#lib-edit-cat option"))).toEqual(["General", "Prompt", "Params"]);
        const content = dialog.querySelector("#lib-edit-params-json");
        for (const name of ["openclaw-textarea-fixed", "openclaw-textarea-json"]) expect(content.classList.contains(name), name).toBe(true);
        expect(content.classList.contains("openclaw-textarea-md")).toBe(false);
    });

    it("ends in Cancel and Save as an equal pair with Save primary at the right", async () => {
        const container = await renderLibrary();
        const actions = container.querySelector("#lib-editor .openclaw-actions-pair");
        expect([...actions.children].map((node) => node.id)).toEqual(["lib-editor-cancel", "lib-editor-save"]);
        expect(texts(actions.children)).toEqual(["Cancel", "Save"]);
        expect(actions.lastElementChild.classList.contains("openclaw-btn-primary")).toBe(true);
        expect(actions.firstElementChild.classList.contains("openclaw-btn-primary")).toBe(false);
    });

    it("opens from + New with the same defaults, closes on Cancel and on a backdrop click only", async () => {
        const container = await renderLibrary();
        const overlay = container.querySelector("#lib-editor-overlay");
        container.querySelector("#lib-new-btn").click();
        expect(overlay.style.display).toBe("flex");
        expect(container.querySelector("#lib-editor-title").textContent).toBe("New Preset");
        expect(container.querySelector("#lib-edit-name").value).toBe("New Preset");
        expect(container.querySelector("#lib-edit-cat").value).toBe("general");
        expect(container.querySelector("#lib-edit-params-json").value).toBe("{}");
        container.querySelector("#lib-editor").dispatchEvent(new MouseEvent("click", { bubbles: true }));
        expect(overlay.style.display).toBe("flex");
        overlay.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        expect(overlay.style.display).toBe("none");
        container.querySelector("#lib-new-btn").click();
        container.querySelector("#lib-editor-cancel").click();
        expect(overlay.style.display).toBe("none");
    });

    it("opens an existing preset from Edit and shows Saving... while the save is pending", async () => {
        const container = await renderLibrary();
        container.querySelector('#lib-list button[data-action="edit"]').click();
        await vi.waitFor(() => expect(container.querySelector("#lib-editor-overlay").style.display).toBe("flex"));
        expect(container.querySelector("#lib-editor-title").textContent).toBe("Edit Preset");
        expect(container.querySelector("#lib-edit-name").value).toBe("Portrait base");
        let release;
        createPreset.mockReturnValue(new Promise((resolve) => { release = resolve; }));
        const updatePreset = (await import("../../../web/openclaw_api.js")).openclawApi;
        updatePreset.updatePreset = vi.fn(() => new Promise((resolve) => { release = resolve; }));
        container.querySelector("#lib-editor-save").click();
        const save = container.querySelector("#lib-editor-save");
        expect(save.textContent).toBe("Saving...");
        expect(save.disabled).toBe(true);
        release({ ok: true });
        await vi.waitFor(() => expect(container.querySelector("#lib-editor-overlay").style.display).toBe("none"));
        expect(container.querySelector("#lib-editor-save").textContent).toBe("Save");
    });
});

for (const { name, prefix, rules } of SHEETS) {
    describe(`Library rules (${name} sheet)`, () => {
        const token = (suffix) => `var(--${prefix}-${suffix})`;

        it("the item is a 12 px surface-2 block of radius 10, with the name 13/600 and the meta 11/14", () => {
            const item = declarationsOf(rules, `.${prefix}-asset-item`);
            expect(item.get("display")).toBe("flex");
            expect(item.get("flex-direction")).toBe("column");
            expect(item.get("gap")).toBe("10px");
            expect(item.get("padding")).toBe("12px");
            expect(item.get("border-radius")).toBe("10px");
            expect(item.get("background")).toBe(token("surface-2"));
            expect(declarationsOf(rules, `.${prefix}-asset-head`).get("gap")).toBe("4px");
            const nameRule = declarationsOf(rules, `.${prefix}-asset-name`);
            expect(nameRule.get("font-size")).toBe(token("font-md"));
            expect(nameRule.get("line-height")).toBe("18px");
            expect(nameRule.get("font-weight")).toBe("600");
            const meta = declarationsOf(rules, `.${prefix}-asset-meta`);
            expect(meta.get("font-size")).toBe(token("font-xs"));
            expect(meta.get("line-height")).toBe("14px");
            expect(meta.get("font-weight")).toBe("400");
            expect(meta.get("color")).toBe(token("text-2"));
        });

        it("the tag is a 20 px rounded neutral chip without a dot, and blue for a pack type", () => {
            const tag = declarationsOf(rules, `.${prefix}-asset-tag`);
            expect(tag.get("height")).toBe("20px");
            expect(tag.get("padding")).toBe("0 8px");
            expect(tag.get("border-radius")).toBe("10px");
            expect(tag.get("font-size")).toBe(token("font-xs"));
            expect(tag.get("color")).toBe(token("text-2"));
            expect(tag.get("background")).toContain(token("tint-neutral"));
            const info = declarationsOf(rules, `.${prefix}-asset-tag-info`);
            expect(info.get("color")).toBe(token("tone-info-on-tint"));
            expect(info.get("background")).toContain(token("tone-info"));
        });

        it("the actions are equal columns of 32 px buttons with 8 px between them", () => {
            const grid = declarationsOf(rules, `.${prefix}-asset-actions`);
            expect(grid.get("display")).toBe("grid");
            expect(grid.get("gap")).toBe("8px");
            for (const count of [2, 3, 4]) {
                expect(declarationsOf(rules, `.${prefix}-asset-actions-${count}`).get("grid-template-columns"), String(count)).toBe(`repeat(${count}, minmax(0, 1fr))`);
            }
            const button = declarationsOf(rules, `.${prefix}-asset-actions > .${prefix}-btn`);
            expect(button.get("min-height")).toBe("32px");
            expect(button.get("min-width")).toBe("0");
            // Board 04 draws every `.btn` with 0 12 side padding; a label that did not fit would be a browser finding.
            expect(button.get("padding")).toBe("0 12px");
        });

        it("the dialog labels read in the primary ink on a 16 px line, as the form-card labels do (board Library :21)", () => {
            const label = declarationsOf(rules, `.${prefix}-dialog .${prefix}-label`);
            expect(label.get("color")).toBe(token("text-1"));
            expect(label.get("line-height")).toBe("16px");
        });

        it("the notes are centred 12 px secondary text and an empty list card is not drawn", () => {
            const note = declarationsOf(rules, `.${prefix}-asset-note`);
            expect(note.get("text-align")).toBe("center");
            expect(note.get("font-size")).toBe(token("font-sm"));
            expect(note.get("color")).toBe(token("text-2"));
            expect(declarationsOf(rules, `.${prefix}-asset-list:empty`).get("display")).toBe("none");
        });

        it("the page keeps its filter row flush under the search field", () => {
            expect(declarationsOf(rules, `.${prefix}-library-page > .${prefix}-filter-row`).get("margin-top")).toBe("0");
        });

        it("the scrim covers the sidebar, never the whole window, and the dialog floats in it as a glass popover", () => {
            const scrim = declarationsOf(rules, `.${prefix}-dialog-scrim`);
            expect(scrim.get("position")).toBe("absolute");
            expect(scrim.get("inset")).toBe("0");
            expect(scrim.get("background")).toBe(token("scrim"));
            expect(scrim.get("align-items")).toBe("flex-start");
            expect(scrim.get("padding")).toBe("96px 32px 16px");
            expect(scrim.get("overflow-y")).toBe("auto");
            expect(scrim.get("z-index")).toBe("30");
            expect(scrim.has("display")).toBe(false);
            const dialog = declarationsOf(rules, `.${prefix}-dialog`);
            expect(dialog.get("width")).toBe("100%");
            expect(dialog.get("max-width")).toBe("496px");
            expect(dialog.get("padding")).toBe("20px");
            expect(dialog.get("border-radius")).toBe("16px");
            expect(dialog.get("gap")).toBe("16px");
            expect(dialog.get("background")).toBe(token("glass-fill"));
            expect(dialog.get("box-shadow")).toBe(token("glass-shadow-lift"));
            const title = declarationsOf(rules, `.${prefix}-dialog-title`);
            expect(title.get("font-size")).toBe(token("font-lg"));
            expect(title.get("line-height")).toBe("20px");
            expect(title.get("font-weight")).toBe("600");
        });

        it("Cancel and Save share the row in two equal columns and the JSON well is 128 px", () => {
            const pair = declarationsOf(rules, `.${prefix}-actions-pair`);
            expect(pair.get("display")).toBe("grid");
            expect(pair.get("grid-template-columns")).toBe("repeat(2, minmax(0, 1fr))");
            expect(pair.get("gap")).toBe("8px");
            const json = declarationsOf(rules, `.${prefix}-textarea-json`);
            expect(json.get("height")).toBe("128px");
            expect(json.get("min-height")).toBe("128px");
        });
    });
}
