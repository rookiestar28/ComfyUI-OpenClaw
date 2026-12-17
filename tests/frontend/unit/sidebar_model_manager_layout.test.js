import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

const searchModels = vi.fn();
const listModelDownloadTasks = vi.fn();
const listModelInstallations = vi.fn();

vi.mock("../../../web/openclaw_api.js", () => ({
    openclawApi: {
        getCapabilities: vi.fn(async () => ({ ok: false })),
        fetch: vi.fn(async () => ({ ok: false })),
        searchModels: (...args) => searchModels(...args),
        listModelDownloadTasks: (...args) => listModelDownloadTasks(...args),
        listModelInstallations: (...args) => listModelInstallations(...args),
        createModelDownloadTask: vi.fn(async () => ({ ok: false, error: "unused" })),
        cancelModelDownloadTask: vi.fn(async () => ({ ok: false, error: "unused" })),
        importDownloadedModel: vi.fn(async () => ({ ok: false, error: "unused" })),
        _path: vi.fn((path) => path),
    },
}));

const { ModelManagerTab } = await import("../../../web/tabs/model_manager_tab.js");

// Board 12, Model Manager: a page title, a filter card (search field full row, source / type / install state as three
// equal columns, the destination override full row, filename and tags as a pair, a small hint, then Refresh All and
// Search as an equal pair with the primary at the right), then one card each for Search Results, Download Tasks and
// Installations. The items are surface-2 blocks with a name and small monospace lines; a lone action sits at the right.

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

const SHA = "a".repeat(64);
const PROVENANCE = { publisher: "maker", license: "open", source_url: "https://example.test/source" };
const ITEMS = [
    { id: "juggernaut-xl-v9", name: "Juggernaut XL v9", model_type: "checkpoint", source: "civitai", download_url: "https://example.test/files/juggernaut-xl-v9.safetensors?token=none", sha256: SHA, provenance: PROVENANCE, tags: ["sdxl", "photoreal"], installed: false },
    { id: "sdxl-vae", name: "SDXL VAE", model_type: "vae", source: "huggingface", installed: true },
    { id: "bare-model", name: "Bare model", model_type: "lora", source: "local", installed: false },
];
const TASKS = [
    { task_id: "dl_run", name: "Juggernaut XL v9", state: "running", progress: 0.42, bytes_downloaded: 2894069760, total_bytes: 6938041600, created_at: 4 },
    { task_id: "dl_done", name: "SDXL VAE", state: "completed", progress: 1, bytes_downloaded: 10, total_bytes: 10, created_at: 3 },
    { task_id: "dl_bad", name: "Flux", state: "failed", progress: 0.1, bytes_downloaded: 5, total_bytes: 0, error: "sha256_mismatch", created_at: 2 },
    { task_id: "dl_old", name: "Done and imported", state: "completed", progress: 1, bytes_downloaded: 1, total_bytes: 1, imported: true, created_at: 1 },
];
const INSTALLATIONS = [
    { model_id: "sdxl-vae", name: "SDXL VAE", model_type: "vae", installation_path: "models/vae/sdxl.vae.safetensors" },
    { model_id: "bare", model_type: "lora", installation_path: "models/loras/bare.safetensors" },
];

beforeEach(() => {
    document.body.replaceChildren();
    for (const mock of [searchModels, listModelDownloadTasks, listModelInstallations]) mock.mockReset();
    searchModels.mockResolvedValue({ ok: true, data: { items: ITEMS } });
    listModelDownloadTasks.mockResolvedValue({ ok: true, data: { tasks: TASKS } });
    listModelInstallations.mockResolvedValue({ ok: true, data: { installations: INSTALLATIONS } });
});

async function renderPage() {
    const container = document.createElement("div");
    document.body.appendChild(container);
    ModelManagerTab.render(container);
    await vi.waitFor(() => {
        expect(container.querySelectorAll("#mm-search-results .openclaw-mm-item")).toHaveLength(3);
        expect(container.querySelectorAll("#mm-tasks .openclaw-mm-item")).toHaveLength(4);
        expect(container.querySelectorAll("#mm-installations .openclaw-mm-item")).toHaveLength(2);
    });
    return container;
}

const texts = (nodes) => Array.from(nodes).map((node) => node.textContent.trim());

describe("Model Manager page structure", () => {
    it("is one scrolling column: title, error box, the filter card, then three list cards", async () => {
        const container = await renderPage();
        const area = container.querySelector(".openclaw-panel > .openclaw-scroll-area");
        expect(area.classList.contains("openclaw-mm-page")).toBe(true);
        expect([...area.children].map((node) => node.className.split(" ")[0])).toEqual([
            "openclaw-page-title",
            "openclaw-error-box",
            "openclaw-card",
            "openclaw-card",
            "openclaw-card",
            "openclaw-card",
        ]);
        const cards = area.querySelectorAll(":scope > .openclaw-card");
        for (const card of cards) expect(card.classList.contains("openclaw-card-form")).toBe(true);
        expect(texts([...cards].slice(1).map((card) => card.querySelector("h3.openclaw-card-title")))).toEqual([
            "Search Results",
            "Download Tasks",
            "Installations",
        ]);
        expect(container.querySelector(".openclaw-section-header")).toBeNull();
        expect(container.querySelector("#mm-search-results").closest(".openclaw-card")).toBe(cards[1]);
        expect(container.querySelector("#mm-tasks").closest(".openclaw-card")).toBe(cards[2]);
        expect(container.querySelector("#mm-installations").closest(".openclaw-card")).toBe(cards[3]);
    });

    it("lays the filter card out as the board lists it and carries no inline presentation styles", async () => {
        const container = await renderPage();
        const filter = container.querySelector(".openclaw-card");
        expect([...filter.children].map((node) => node.id || node.className.split(" ")[0])).toEqual([
            "mm-query",
            "openclaw-mm-triple",
            "mm-destination-subdir",
            "openclaw-grid-2",
            "openclaw-mm-hint",
            "openclaw-actions-pair",
        ]);
        expect(filter.classList.contains("openclaw-mm-filter")).toBe(true);
        const triple = filter.querySelector(".openclaw-mm-triple");
        expect([...triple.children].map((node) => node.id)).toEqual(["mm-source", "mm-type", "mm-installed"]);
        expect(triple.querySelector("#mm-type").tagName).toBe("SELECT");
        expect(triple.querySelector("#mm-installed").tagName).toBe("SELECT");
        expect([...filter.querySelector(".openclaw-grid-2").children].map((node) => node.id)).toEqual(["mm-filename", "mm-tags"]);
        const pair = [...filter.querySelector(".openclaw-actions-pair").children];
        expect(texts(pair)).toEqual(["Refresh All", "Search"]);
        expect(pair[1].classList.contains("openclaw-btn-primary")).toBe(true);
        expect(pair[0].classList.contains("openclaw-btn-primary")).toBe(false);
        for (const field of filter.querySelectorAll("input, select")) expect(field.getAttribute("aria-label"), field.id).toBeTruthy();
        expect(container.querySelector("#mm-query").getAttribute("aria-label")).toBe("Search id/name/tags");
        const styled = [...container.querySelectorAll("[style]")];
        expect(styled).toHaveLength(1);
        expect(styled[0].classList.contains("openclaw-error-box")).toBe(true);
    });

    it("keeps the model type options unchanged", async () => {
        const container = await renderPage();
        const options = [...container.querySelectorAll("#mm-type option")].map((option) => option.value);
        expect(options[0]).toBe("");
        expect(options).toContain("checkpoint");
        expect(options).toContain("detection");
        expect(options).toHaveLength(22);
        expect([...container.querySelectorAll("#mm-installed option")].map((option) => option.value)).toEqual(["", "false", "true"]);
    });
});

describe("Model Manager items", () => {
    it("draws a search result with name, state chip, monospace lines and a lone Queue Download at the right", async () => {
        const container = await renderPage();
        const [ready, installed, bare] = container.querySelectorAll("#mm-search-results .openclaw-mm-item");
        expect(ready.querySelector(".openclaw-mm-head > .openclaw-mm-body > .openclaw-mm-name").textContent).toBe("Juggernaut XL v9");
        expect(ready.querySelector(".openclaw-mm-head > .openclaw-chip").textContent).toBe("Catalog");
        expect([...ready.querySelectorAll(".openclaw-mm-line")].map((node) => node.classList.contains("openclaw-mm-muted"))).toEqual([false, true, true]);
        expect(texts(ready.querySelectorAll(".openclaw-mm-line"))).toEqual([
            "id=juggernaut-xl-v9 | type=checkpoint | source=civitai",
            "https://example.test/files/juggernaut-xl-v9.safetensors?token=none",
            "tags: sdxl, photoreal",
        ]);
        expect(ready.querySelector(".openclaw-mm-warn")).toBeNull();
        const queue = ready.querySelector(".openclaw-actions-end > button");
        expect(queue.textContent).toBe("Queue Download");
        expect(queue.disabled).toBe(false);
        expect(queue.dataset.action).toBe("queue");
        expect(installed.querySelector(".openclaw-chip").classList.contains("openclaw-chip-ok")).toBe(true);
        expect(installed.querySelector(".openclaw-chip").textContent).toBe("Installed");
        expect(installed.querySelector("button")).toBeNull();
        expect(bare.querySelector(".openclaw-mm-warn").textContent).toBe("Missing download contract fields (url/sha256/provenance).");
        expect(texts(bare.querySelectorAll(".openclaw-mm-line"))).toEqual(["id=bare-model | type=lora | source=local"]);
        expect(bare.querySelector(".openclaw-actions-end > button").disabled).toBe(true);
    });

    it("warns about a missing download contract only on a catalog row: installed or complete rows never warn", async () => {
        const complete = { download_url: "https://example.test/files/model.safetensors", sha256: SHA, provenance: PROVENANCE };
        searchModels.mockResolvedValue({
            ok: true,
            data: {
                items: [
                    { id: "catalog-complete", name: "Catalog complete", model_type: "checkpoint", source: "civitai", installed: false, ...complete },
                    { id: "catalog-missing", name: "Catalog missing", model_type: "lora", source: "local", installed: false },
                    { id: "installed-complete", name: "Installed complete", model_type: "vae", source: "huggingface", installed: true, ...complete },
                    { id: "installed-missing", name: "Installed missing", model_type: "vae", source: "huggingface", installed: true },
                ],
            },
        });
        const container = document.createElement("div");
        document.body.appendChild(container);
        ModelManagerTab.render(container);
        await vi.waitFor(() => expect(container.querySelectorAll("#mm-search-results .openclaw-mm-item")).toHaveLength(4));
        const warned = [...container.querySelectorAll("#mm-search-results .openclaw-mm-item")].map((item) => ({
            name: item.querySelector(".openclaw-mm-name").textContent,
            warn: item.querySelector(".openclaw-mm-warn")?.textContent ?? null,
        }));
        expect(warned).toEqual([
            { name: "Catalog complete", warn: null },
            { name: "Catalog missing", warn: "Missing download contract fields (url/sha256/provenance)." },
            { name: "Installed complete", warn: null },
            { name: "Installed missing", warn: null },
        ]);
    });

    it("draws a download task as text lines with one lone action: Cancel, Import, or none, and an error line when it failed", async () => {
        const container = await renderPage();
        const [running, completed, failed, imported] = container.querySelectorAll("#mm-tasks .openclaw-mm-item");
        expect(texts(running.querySelectorAll(".openclaw-mm-line"))).toEqual([
            "task=dl_run | state=running | progress=42%",
            "bytes=2894069760/6938041600",
        ]);
        const cancel = running.querySelector(".openclaw-actions-end > button");
        expect(cancel.textContent).toBe("Cancel");
        expect(cancel.classList.contains("openclaw-btn-danger")).toBe(true);
        expect(running.querySelector(".openclaw-progress, progress")).toBeNull();
        expect([...running.querySelectorAll(".openclaw-mm-line")].map((node) => node.classList.contains("openclaw-mm-muted"))).toEqual([false, true]);
        const importButton = completed.querySelector(".openclaw-actions-end > button");
        expect(importButton.textContent).toBe("Import");
        expect(importButton.classList.contains("openclaw-btn-primary")).toBe(true);
        expect(failed.querySelector("button")).toBeNull();
        const error = failed.querySelector(".openclaw-mm-line.openclaw-mm-error");
        expect(error.textContent).toBe("error=sha256_mismatch");
        expect(imported.querySelector("button")).toBeNull();
        expect(texts(imported.querySelectorAll(".openclaw-mm-line"))[1]).toBe("bytes=1/1 | imported");
        for (const button of container.querySelectorAll("#mm-tasks button, #mm-search-results button")) {
            expect(button.classList.contains("openclaw-btn-sm")).toBe(false);
        }
    });

    it("draws an installation as a name, a model line and a wrapping path line, with no button", async () => {
        const container = await renderPage();
        const [first, second] = container.querySelectorAll("#mm-installations .openclaw-mm-item");
        expect(first.querySelector(".openclaw-mm-name").textContent).toBe("SDXL VAE");
        expect(texts(first.querySelectorAll(".openclaw-mm-line"))).toEqual([
            "model_id=sdxl-vae | type=vae",
            "path=models/vae/sdxl.vae.safetensors",
        ]);
        expect(second.querySelector(".openclaw-mm-name").textContent).toBe("bare");
        expect([...first.querySelectorAll(".openclaw-mm-line")].map((node) => node.classList.contains("openclaw-mm-muted"))).toEqual([false, true]);
        expect(first.querySelector("button")).toBeNull();
    });

    it("keeps the empty and loading texts", async () => {
        searchModels.mockResolvedValue({ ok: true, data: { items: [] } });
        listModelDownloadTasks.mockResolvedValue({ ok: true, data: { tasks: [] } });
        listModelInstallations.mockResolvedValue({ ok: true, data: { installations: [] } });
        const container = document.createElement("div");
        document.body.appendChild(container);
        ModelManagerTab.render(container);
        expect(container.querySelector("#mm-tasks").textContent.trim()).toBe("Loading...");
        await vi.waitFor(() => expect(container.querySelector("#mm-installations").textContent).toContain("No managed installations."));
        expect(container.querySelector("#mm-search-results").textContent).toContain("No matching models.");
        expect(container.querySelector("#mm-tasks").textContent).toContain("No download tasks.");
    });
});

describe.each(SHEETS)("Model Manager rules in the $name sheet", ({ prefix, rules }) => {
    const v = (name) => `var(--${prefix}-${name})`;

    it("tightens the filter card gap to 8 px with a rule that outranks the form card gap", () => {
        expect(declarationsOf(rules, `.${prefix}-card-form.${prefix}-mm-filter`).get("gap")).toBe("8px");
    });

    it("pairs the filename and tags fields 8 px apart inside the filter card only", () => {
        expect(declarationsOf(rules, `.${prefix}-card-form.${prefix}-mm-filter .${prefix}-grid-2`).get("gap")).toBe("8px");
        expect(declarationsOf(rules, `.${prefix}-grid-2`).get("gap")).toBe(v("space-md"));
    });

    it("makes the filter's source, type and install-state fields three equal shrinkable columns and the hint 11 px tertiary", () => {
        const triple = declarationsOf(rules, `.${prefix}-mm-triple`);
        expect(triple.get("display")).toBe("grid");
        expect(triple.get("grid-template-columns")).toBe("repeat(3, minmax(0, 1fr))");
        expect(triple.get("gap")).toBe("8px");
        expect(declarationsOf(rules, `.${prefix}-mm-triple > *`).get("min-width")).toBe("0");
        const hint = declarationsOf(rules, `.${prefix}-mm-hint`);
        expect(hint.get("font-size")).toBe(v("font-xs"));
        expect(hint.get("line-height")).toBe("14px");
        expect(hint.get("padding")).toBe("4px 0");
        expect(hint.get("color")).toBe(v("text-3"));
    });

    it("draws an item as a surface-2 block (padding 12, radius 10, gap 10) and spaces the items by the card gap of 12", () => {
        const list = declarationsOf(rules, `.${prefix}-mm-list`);
        expect(list.get("flex-direction")).toBe("column");
        expect(list.get("gap")).toBe("12px");
        const item = declarationsOf(rules, `.${prefix}-mm-item`);
        expect(item.get("display")).toBe("flex");
        expect(item.get("flex-direction")).toBe("column");
        expect(item.get("gap")).toBe("10px");
        expect(item.get("padding")).toBe("12px");
        expect(item.get("border-radius")).toBe("10px");
        expect(item.get("background")).toBe(v("surface-2"));
    });

    it("puts the body (gap 4) and the state chip side by side at the top of a search result", () => {
        const head = declarationsOf(rules, `.${prefix}-mm-head`);
        expect(head.get("display")).toBe("flex");
        expect(head.get("align-items")).toBe("flex-start");
        expect(head.get("gap")).toBe("10px");
        expect(declarationsOf(rules, `.${prefix}-mm-head > .${prefix}-chip`).get("flex")).toBe("none");
        const body = declarationsOf(rules, `.${prefix}-mm-body`);
        expect(body.get("flex")).toBe("1");
        expect(body.get("min-width")).toBe("0");
        expect(body.get("flex-direction")).toBe("column");
        expect(body.get("gap")).toBe("4px");
    });

    it("sets the name 13/18/600 and the lines 11/14 monospace that wrap, secondary lines in the tertiary tone", () => {
        const name = declarationsOf(rules, `.${prefix}-mm-name`);
        expect(name.get("font-size")).toBe(v("font-md"));
        expect(name.get("line-height")).toBe("18px");
        expect(name.get("font-weight")).toBe("600");
        expect(name.get("color")).toBe(v("text-1"));
        expect(name.get("overflow-wrap")).toBe("anywhere");
        const line = declarationsOf(rules, `.${prefix}-mm-line`);
        expect(line.get("font-family")).toBe(v("font-mono"));
        expect(line.get("font-size")).toBe(v("font-xs"));
        expect(line.get("line-height")).toBe("14px");
        expect(line.get("overflow-wrap")).toBe("anywhere");
        expect(line.get("color")).toBe(v("text-2"));
        expect(declarationsOf(rules, `.${prefix}-mm-muted`).get("color")).toBe(v("text-3"));
        const order = rules.map((rule) => rule.selector);
        expect(order.indexOf(`.${prefix}-mm-muted`)).toBeGreaterThan(order.indexOf(`.${prefix}-mm-line`));
    });

    it("tones the missing-contract line yellow and the failed-task line red at 11/14", () => {
        const warn = declarationsOf(rules, `.${prefix}-mm-warn`);
        expect(warn.get("font-size")).toBe(v("font-xs"));
        expect(warn.get("line-height")).toBe("14px");
        expect(warn.get("color")).toBe(v("tone-warn-on-tint"));
        expect(declarationsOf(rules, `.${prefix}-mm-error`).get("color")).toBe(v("tone-error-on-tint"));
        const order = rules.map((rule) => rule.selector);
        expect(order.indexOf(`.${prefix}-mm-error`)).toBeGreaterThan(order.indexOf(`.${prefix}-mm-line`));
    });
});
