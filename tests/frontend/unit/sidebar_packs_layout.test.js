import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

const getPacks = vi.fn();
const importPack = vi.fn();

vi.mock("../../../web/openclaw_api.js", () => ({
    openclawApi: {
        getCapabilities: vi.fn(async () => ({ ok: false })),
        fetch: vi.fn(async () => ({ ok: false })),
        getPacks: (...args) => getPacks(...args),
        importPack: (...args) => importPack(...args),
        exportPack: vi.fn(async () => ({ ok: false, error: "unused" })),
        deletePack: vi.fn(async () => ({ ok: false, error: "unused" })),
        _path: vi.fn((path) => path),
    },
}));

const { PacksTab } = await import("../../../web/tabs/packs_tab.js");

// Board 11, Asset Packs: a page title, the Refresh / Import Pack pair across the row (primary at the right), then one
// list card whose items are surface-2 blocks (name with version, description, author line, an equal Export / Uninstall
// pair); the empty and loading states are one 180 px recessed well with a hairline ring, a 28 px package icon and a 12 px
// line of text, drawn inside the card.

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

const PACKS = [
    { name: "anime-styles", version: "1.2.0", description: "Prompt presets for portraits.", type: "preset", author: "rookie" },
    { name: "night-city", version: "0.4.1", type: "template" },
];

beforeEach(() => {
    document.body.replaceChildren();
    getPacks.mockReset();
    importPack.mockReset();
    getPacks.mockResolvedValue({ ok: true, data: { packs: PACKS } });
});

async function renderPacks() {
    const container = document.createElement("div");
    document.body.appendChild(container);
    PacksTab.render(container);
    await vi.waitFor(() => expect(container.querySelector("#pack-list .openclaw-pack-item, #pack-list .openclaw-pack-state")).not.toBeNull());
    return container;
}

const texts = (nodes) => Array.from(nodes).map((node) => node.textContent.trim());

describe("Packs page structure", () => {
    it("is one scrolling page: title, error box, the Refresh and Import pair, then the list card", async () => {
        const container = await renderPacks();
        const area = container.querySelector(".openclaw-panel > .openclaw-scroll-area");
        expect(area.classList.contains("openclaw-packs-page")).toBe(true);
        expect(container.querySelectorAll(".openclaw-card")).toHaveLength(0);
        const kids = [...area.children].filter((node) => !node.hidden);
        expect(kids.map((node) => node.id || node.className.split(" ")[0])).toEqual([
            "openclaw-page-title",
            "openclaw-error-box",
            "pack-toolbar",
            "pack-list",
        ]);
        expect(area.firstElementChild.textContent).toBe("Asset Packs");
        expect(container.querySelector("#pack-import-input").hidden).toBe(true);
    });

    it("puts Refresh and Import Pack in an equal pair with the primary at the right", async () => {
        const container = await renderPacks();
        const bar = container.querySelector("#pack-toolbar");
        expect(bar.classList.contains("openclaw-actions-pair")).toBe(true);
        const buttons = [...bar.children];
        expect(texts(buttons)).toEqual(["Refresh", "Import Pack"]);
        expect(buttons[0].id).toBe("pack-refresh-btn");
        expect(buttons[1].id).toBe("pack-import-btn");
        expect(buttons[1].classList.contains("openclaw-btn-primary")).toBe(true);
        expect(buttons[0].classList.contains("openclaw-btn-primary")).toBe(false);
        for (const button of buttons) expect(button.classList.contains("openclaw-btn-sm")).toBe(false);
    });

    it("carries no inline presentation styles apart from the hidden error box", async () => {
        const container = await renderPacks();
        const styled = [...container.querySelectorAll("[style]")];
        expect(styled).toHaveLength(1);
        expect(styled[0].classList.contains("openclaw-error-box")).toBe(true);
    });

    it("lists each pack as a block with name and version, description, author line and an equal action pair", async () => {
        const container = await renderPacks();
        const list = container.querySelector("#pack-list");
        expect(list.classList.contains("openclaw-list-card")).toBe(true);
        const items = list.querySelectorAll(".openclaw-pack-item");
        expect(items).toHaveLength(2);
        const first = items[0];
        expect(first.querySelector(".openclaw-pack-name").firstChild.textContent.trim()).toBe("anime-styles");
        expect(first.querySelector(".openclaw-pack-version").textContent).toBe("v1.2.0");
        expect(first.querySelector(".openclaw-pack-desc").textContent).toBe("Prompt presets for portraits.");
        expect(first.querySelector(".openclaw-pack-meta").textContent).toBe("Author: rookie \u2022 Type: preset");
        const second = items[1];
        expect(second.querySelector(".openclaw-pack-desc").textContent).toBe("No description");
        expect(second.querySelector(".openclaw-pack-meta").textContent).toBe("Author: Unknown \u2022 Type: template");
        const actions = first.querySelector(".openclaw-pack-actions");
        expect(actions.classList.contains("openclaw-actions-pair")).toBe(true);
        const buttons = [...actions.children];
        expect(texts(buttons)).toEqual(["Export", "Uninstall"]);
        expect(buttons.map((button) => button.dataset.action)).toEqual(["export", "delete"]);
        expect(buttons[1].classList.contains("openclaw-btn-danger")).toBe(true);
        for (const button of buttons) {
            expect(button.classList.contains("openclaw-btn-primary")).toBe(false);
            expect(button.classList.contains("openclaw-btn-sm")).toBe(false);
        }
    });
});

describe("Packs states", () => {
    it("shows the empty state as a recessed well with a 28 px package icon", async () => {
        getPacks.mockResolvedValue({ ok: true, data: { packs: [] } });
        const container = await renderPacks();
        const state = container.querySelector("#pack-list > .openclaw-pack-state");
        expect(state).not.toBeNull();
        expect(state.textContent.trim()).toBe("No packs installed.");
        const icon = state.querySelector("svg");
        expect(icon.getAttribute("width")).toBe("28");
        expect(icon.getAttribute("aria-hidden")).toBe("true");
    });

    it("shows Loading... in the same block while the request is pending", async () => {
        getPacks.mockReturnValue(new Promise(() => {}));
        const container = await renderPacks();
        const state = container.querySelector("#pack-list > .openclaw-pack-state");
        expect(state.textContent.trim()).toBe("Loading...");
        expect(state.querySelector("svg")).not.toBeNull();
    });

    it("leaves the list card empty and shows the card error banner when the request fails", async () => {
        getPacks.mockResolvedValue({ ok: false, error: "Server unavailable" });
        const container = document.createElement("div");
        document.body.appendChild(container);
        PacksTab.render(container);
        const box = container.querySelector(".openclaw-error-box");
        await vi.waitFor(() => expect(box.textContent).toContain("Server unavailable"));
        expect(box.querySelector(".openclaw-error-text").textContent).toBe("Server unavailable");
        expect(container.querySelector("#pack-list").childElementCount).toBe(0);
    });

    it("keeps the importing state: the primary reads Importing... and is disabled until the import settles", async () => {
        vi.stubGlobal("confirm", vi.fn(() => true));
        vi.stubGlobal("alert", vi.fn());
        let release;
        importPack.mockReturnValue(new Promise((resolve) => { release = resolve; }));
        const container = await renderPacks();
        const input = container.querySelector("#pack-import-input");
        const file = new File(["PK"], "sample.zip", { type: "application/zip" });
        Object.defineProperty(input, "files", { value: [file], configurable: true });
        input.dispatchEvent(new Event("change"));
        const button = container.querySelector("#pack-import-btn");
        await vi.waitFor(() => expect(button.textContent).toBe("Importing..."));
        expect(button.disabled).toBe(true);
        release({ ok: true, data: { pack: { name: "x", version: "1" } } });
        await vi.waitFor(() => expect(button.textContent).toBe("Import Pack"));
        expect(button.disabled).toBe(false);
        vi.unstubAllGlobals();
    });
});

describe.each(SHEETS)("Packs rules in the $name sheet", ({ prefix, rules }) => {
    const v = (name) => `var(--${prefix}-${name})`;

    it("draws an item as a surface-2 block of 12 px padding and radius 10", () => {
        const item = declarationsOf(rules, `.${prefix}-pack-item`);
        expect(item.get("display")).toBe("flex");
        expect(item.get("flex-direction")).toBe("column");
        expect(item.get("gap")).toBe("10px");
        expect(item.get("padding")).toBe("12px");
        expect(item.get("border-radius")).toBe("10px");
        expect(item.get("background")).toBe(v("surface-2"));
        const head = declarationsOf(rules, `.${prefix}-pack-head`);
        expect(head.get("flex-direction")).toBe("column");
        expect(head.get("gap")).toBe("4px");
        expect(head.get("min-width")).toBe("0");
    });

    it("sets the name 13/600 primary text, the version 11 px, the description 12 px and the author line 11 px tertiary", () => {
        const name = declarationsOf(rules, `.${prefix}-pack-name`);
        expect(name.get("font-size")).toBe(v("font-md"));
        expect(name.get("font-weight")).toBe("600");
        expect(name.get("color")).toBe(v("text-1"));
        const version = declarationsOf(rules, `.${prefix}-pack-version`);
        expect(version.get("font-size")).toBe(v("font-xs"));
        expect(version.get("font-weight")).toBe("400");
        const desc = declarationsOf(rules, `.${prefix}-pack-desc`);
        expect(desc.get("font-size")).toBe(v("font-sm"));
        expect(desc.get("color")).toBe(v("text-2"));
        const meta = declarationsOf(rules, `.${prefix}-pack-meta`);
        expect(meta.get("font-size")).toBe(v("font-xs"));
        expect(meta.get("color")).toBe(v("text-3"));
    });

    it("leaves the Export and Uninstall button size to the shared button (32 px, 12 px side padding)", () => {
        const found = rules.filter((rule) => rule.selector === `.${prefix}-pack-actions > .${prefix}-btn`);
        expect(found).toHaveLength(0);
    });

    it("draws the empty and loading state as a 180 px well with a hairline ring and a tertiary icon", () => {
        const state = declarationsOf(rules, `.${prefix}-pack-state`);
        expect(state.get("display")).toBe("flex");
        expect(state.get("flex-direction")).toBe("column");
        expect(state.get("align-items")).toBe("center");
        expect(state.get("justify-content")).toBe("center");
        expect(state.get("gap")).toBe("10px");
        expect(state.get("height")).toBe("180px");
        expect(state.get("box-sizing")).toBe("border-box");
        expect(state.get("border-radius")).toBe("10px");
        expect(state.get("background")).toBe(v("well"));
        expect(state.get("box-shadow")).toBe(`inset 0 0 0 1px ${v("line-strong")}`);
        expect(state.get("font-size")).toBe(v("font-sm"));
        expect(state.get("line-height")).toBe("16px");
        expect(state.get("color")).toBe(v("text-2"));
        expect(declarationsOf(rules, `.${prefix}-pack-state > svg`).get("color")).toBe(v("text-3"));
    });

    it("hides the list card while it holds nothing", () => {
        expect(declarationsOf(rules, `.${prefix}-pack-list:empty`).get("display")).toBe("none");
    });
});
