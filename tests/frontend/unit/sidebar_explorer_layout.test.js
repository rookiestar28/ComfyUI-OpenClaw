import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

const getInventory = vi.fn();
const runPreflight = vi.fn();
const listCheckpoints = vi.fn();

vi.mock("../../../web/openclaw_api.js", () => ({
    openclawApi: {
        getCapabilities: vi.fn(async () => ({ ok: false })),
        fetch: vi.fn(async () => ({ ok: false })),
        getInventory: (...args) => getInventory(...args),
        runPreflight: (...args) => runPreflight(...args),
        listCheckpoints: (...args) => listCheckpoints(...args),
        createCheckpoint: vi.fn(async () => ({ ok: true })),
        _path: vi.fn((path) => path),
    },
}));

const { ExplorerTab } = await import("../../../web/tabs/explorer_tab.js");

// Board 10, Explorer: a page title above two stacked cards. The Inventory card holds the view switch, the search field,
// the status line and a fixed-height list well; the Preflight Diagnostics card holds the description, the workflow well,
// Clear and Run Preflight as an equal pair, and the result as a block one surface level up.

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

const NODES = Array.from({ length: 105 }, (_, index) => `Node${String(index).padStart(3, "0")}`);
const INVENTORY = {
    nodes: NODES,
    models: { checkpoints: ["juggernautXL_v9.safetensors", "sd_xl_base_1.0.safetensors"] },
    snapshot_ts: 1765831267,
    scan_state: "idle",
    stale: false,
};
const REPORT_BAD = {
    ok: false,
    summary: { missing_nodes: 2, missing_models: 1, suppressed_missing_nodes: 1, suppressed_missing_models: 0 },
    missing_nodes: [{ class_type: "IPAdapterAdvanced", count: 1 }, { class_type: "CLIPTextEncode", count: 2 }],
    missing_models: [{ type: "checkpoints", name: "realvisxl_v4.safetensors", count: 1 }],
    suppressed_missing_nodes: [{ node_id: "12", class_type: "UpscaleModelLoader" }],
    suppressed_missing_models: [],
};
const REPORT_OK = { ok: true, summary: { missing_nodes: 0, missing_models: 0 }, missing_nodes: [], missing_models: [] };

beforeEach(() => {
    document.body.replaceChildren();
    localStorage.clear();
    for (const mock of [getInventory, runPreflight, listCheckpoints]) mock.mockReset();
    getInventory.mockResolvedValue({ ok: true, data: INVENTORY });
    runPreflight.mockResolvedValue({ ok: true, data: REPORT_BAD });
    // These tests only look at the view switch; the snapshot list has its own tests (explorer_snapshots.test.js), so the
    // list request is answered "not ok" here.
    listCheckpoints.mockResolvedValue({ ok: false, error: "unused" });
});

afterEach(() => {
    vi.useRealTimers();
});

async function renderExplorer() {
    const container = document.createElement("div");
    document.body.appendChild(container);
    await ExplorerTab.render(container);
    await vi.waitFor(() => expect(container.querySelector(".openclaw-inv-item")).not.toBeNull());
    return container;
}

async function runPreflightWith(container, report = REPORT_BAD) {
    runPreflight.mockResolvedValue({ ok: true, data: report });
    container.querySelector("#explorer-workflow").value = '{"3": {"class_type": "KSampler"}}';
    container.querySelector("#explorer-run-btn").click();
    await vi.waitFor(() => expect(container.querySelector(".openclaw-preflight-verdict")).not.toBeNull());
}

const texts = (nodes) => Array.from(nodes).map((node) => node.textContent.trim());

describe("Explorer structure", () => {
    it("is one scrolling page: the title, then the Inventory card, then the Preflight Diagnostics card", async () => {
        const container = await renderExplorer();
        const area = container.querySelector(".openclaw-panel > .openclaw-scroll-area.openclaw-explorer-page");
        expect(area).not.toBeNull();
        expect([...area.children].map((node) => node.tagName.toLowerCase() + "." + node.classList[0])).toEqual(["h2.openclaw-page-title", "div.openclaw-card", "div.openclaw-card"]);
        for (const card of [...area.children].slice(1)) expect(card.classList.contains("openclaw-card-form")).toBe(true);
        for (const old of ["explorer-layout", "explorer-sidebar", "explorer-main", "subtabs", "tab-content"]) {
            expect(container.querySelector(`.openclaw-${old}`), old).toBeNull();
        }
        expect(container.querySelector("[style]")).toBeNull();
    });

    it("draws the view switch as a labelled two-key segmented group with Inventory pressed", async () => {
        const container = await renderExplorer();
        const group = container.querySelector(".openclaw-card .openclaw-segmented");
        expect(group.getAttribute("role")).toBe("group");
        expect(group.getAttribute("aria-label")).toBe("View");
        expect(group.classList.contains("openclaw-segmented-2")).toBe(true);
        const buttons = [...group.querySelectorAll("button")];
        expect(texts(buttons)).toEqual(["Inventory", "Snapshots"]);
        expect(buttons.map((button) => button.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
        for (const button of buttons) {
            expect(button.classList.contains("openclaw-segment")).toBe(true);
            expect(button.classList.contains("openclaw-btn")).toBe(false);
            expect(button.classList.contains("active")).toBe(false);
        }
        expect(group.parentElement.firstElementChild).toBe(group);
    });

    it("switches to Snapshots and back, moving aria-pressed and the visible view", async () => {
        const container = await renderExplorer();
        const [inventory, snapshots] = container.querySelectorAll(".openclaw-segmented button");
        const inventoryView = container.querySelector("#explorer-view-inventory");
        const snapshotView = container.querySelector("#explorer-view-snapshots");
        expect(inventoryView.hidden).toBe(false);
        expect(snapshotView.hidden).toBe(true);
        snapshots.click();
        expect([inventory, snapshots].map((button) => button.getAttribute("aria-pressed"))).toEqual(["false", "true"]);
        expect(inventoryView.hidden).toBe(true);
        expect(snapshotView.hidden).toBe(false);
        expect(listCheckpoints).toHaveBeenCalledTimes(1);
        inventory.click();
        expect([inventory, snapshots].map((button) => button.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
        expect(inventoryView.hidden).toBe(false);
        expect(snapshotView.hidden).toBe(true);
    });

    it("keeps the search field full width with its placeholder and a label for assistive technology", async () => {
        const container = await renderExplorer();
        const search = container.querySelector("#explorer-search");
        expect(search.getAttribute("placeholder")).toBe("Search nodes or models...");
        expect(search.getAttribute("aria-label")).toBe("Search nodes or models");
        expect(search.classList.contains("openclaw-input")).toBe(true);
    });
});

describe("Explorer inventory", () => {
    it("prints the status line, then group headings, rows and the more row inside one list well", async () => {
        const container = await renderExplorer();
        const status = container.querySelector(".openclaw-inventory-status");
        expect(status.textContent).toMatch(/^Snapshot: /);
        const list = container.querySelector(".openclaw-inventory-list");
        const kids = [...list.children];
        expect(kids[0].tagName).toBe("H4");
        expect(kids[0].className.split(" ")[0]).toBe("openclaw-inv-group");
        expect(kids[0].textContent).toBe("Nodes (105)");
        expect(list.querySelectorAll(".openclaw-inv-item")).toHaveLength(102);
        expect(texts(list.querySelectorAll(".openclaw-inv-more"))).toEqual(["...and 5 more"]);
        const groups = texts(list.querySelectorAll(".openclaw-inv-group"));
        expect(groups).toEqual(["Nodes (105)", "checkpoints (2)"]);
        expect(list.querySelector("[style]")).toBeNull();
        expect(list.querySelector(".openclaw-inv-item[title]").title).toMatch(/safetensors$/);
    });

    it("adds the stale state and the last error to the status line, in the same order as before", async () => {
        getInventory.mockResolvedValue({ ok: true, data: { ...INVENTORY, stale: true, last_error: "disk busy", scan_state: "idle" } });
        const container = document.createElement("div");
        document.body.appendChild(container);
        vi.useFakeTimers();
        await ExplorerTab.render(container);
        await vi.advanceTimersByTimeAsync(0);
        const text = container.querySelector(".openclaw-inventory-status").textContent;
        expect(text).toMatch(/State: stale Last error: disk busy$/);
    });

    it("filters the list by the search text after the debounce", async () => {
        const container = await renderExplorer();
        vi.useFakeTimers();
        const search = container.querySelector("#explorer-search");
        search.value = "juggernaut";
        search.dispatchEvent(new Event("input"));
        vi.advanceTimersByTime(300);
        expect(texts(container.querySelectorAll(".openclaw-inventory-list .openclaw-inv-group"))).toEqual(["checkpoints (1)"]);
    });
});

describe("Explorer preflight", () => {
    it("starts with the card title, the unchanged description, a fixed monospace well and Clear beside Run Preflight", async () => {
        const container = await renderExplorer();
        const card = container.querySelectorAll(".openclaw-card")[1];
        expect(card.children[0].matches("h3.openclaw-card-title")).toBe(true);
        expect(card.children[0].textContent).toBe("Preflight Diagnostics");
        expect(card.children[1].className.split(" ")[0]).toBe("openclaw-card-note");
        expect(card.children[1].textContent).toBe("Paste workflow JSON or API prompt JSON to check for missing nodes/models compatible with this environment.");
        const well = card.querySelector("textarea");
        expect(well.id).toBe("explorer-workflow");
        expect(well.getAttribute("aria-label")).toBe("Workflow JSON");
        expect(well.getAttribute("placeholder")).toBe('Paste workflow JSON here... {"3": {"class_type": ...}}');
        for (const name of ["openclaw-textarea", "openclaw-textarea-fixed", "openclaw-textarea-workflow"]) expect(well.classList.contains(name), name).toBe(true);
        const actions = card.querySelector(".openclaw-actions-pair");
        expect([...actions.children].map((node) => node.id)).toEqual(["explorer-clear-btn", "explorer-run-btn"]);
        expect(texts(actions.children)).toEqual(["Clear", "Run Preflight"]);
        expect(actions.lastElementChild.classList.contains("openclaw-btn-primary")).toBe(true);
        expect(actions.firstElementChild.classList.contains("openclaw-btn-primary")).toBe(false);
        expect(container.querySelector(".openclaw-preflight-results").hidden).toBe(true);
    });

    it("shows the verdict as a coloured dot and the unchanged text, with Save Snapshot beside it", async () => {
        const container = await renderExplorer();
        await runPreflightWith(container, REPORT_BAD);
        const results = container.querySelector(".openclaw-preflight-results");
        expect(results.hidden).toBe(false);
        expect(results.closest(".openclaw-card")).toBe(container.querySelectorAll(".openclaw-card")[1]);
        const row = results.querySelector(".openclaw-preflight-verdict-row");
        const verdict = row.querySelector(".openclaw-preflight-verdict");
        expect(verdict.textContent).toBe("Issues Detected");
        expect(verdict.classList.contains("openclaw-preflight-verdict-error")).toBe(true);
        const dot = row.querySelector(".openclaw-preflight-dot");
        expect(dot.getAttribute("aria-hidden")).toBe("true");
        expect(verdict.firstElementChild).toBe(dot);
        expect(/[\u2705\u274C]/.test(row.textContent)).toBe(false);
        const save = row.querySelector("button");
        expect(save.textContent).toBe("Save Snapshot");
        expect(save.className.split(" ")[0]).toBe("openclaw-btn");
        expect(save.classList.contains("openclaw-btn-primary")).toBe(false);
        expect(row.lastElementChild).toBe(save);
    });

    it("shows a green verdict with the unchanged text when the workflow is compatible", async () => {
        const container = await renderExplorer();
        await runPreflightWith(container, REPORT_OK);
        const verdict = container.querySelector(".openclaw-preflight-verdict");
        expect(verdict.textContent).toBe("Workflow Compatible");
        expect(verdict.classList.contains("openclaw-preflight-verdict-ok")).toBe(true);
        expect(container.querySelector(".openclaw-preflight-section")).toBeNull();
    });

    it("lists Missing Nodes with the replacement hint, Missing Models and the suppressed findings in sections", async () => {
        const container = await renderExplorer();
        await runPreflightWith(container, REPORT_BAD);
        const sections = [...container.querySelectorAll(".openclaw-preflight-section")];
        expect(sections.map((section) => section.querySelector("h4").textContent)).toEqual(["Missing Nodes (2)", "Missing Models (1)", "Inactive Branch Findings Suppressed (1)"]);
        for (const section of sections) expect(section.querySelector("h4").className.split(" ")[0]).toBe("openclaw-preflight-heading");
        const nodeItems = texts(sections[0].querySelectorAll("li"));
        expect(nodeItems).toEqual(["IPAdapterAdvanced (x1)", "CLIPTextEncode (x2) Try: CLIPTextEncodeSDXL"]);
        expect(sections[0].querySelector(".openclaw-preflight-hint").textContent).toBe("Try: CLIPTextEncodeSDXL");
        expect(texts(sections[1].querySelectorAll("li"))).toEqual(["checkpoints: realvisxl_v4.safetensors (x1)"]);
        const note = sections[2].querySelector(".openclaw-preflight-note");
        expect(note.textContent).toBe("Muted or bypassed workflow branches are not counted as actionable missing dependencies.");
        expect(texts(sections[2].querySelectorAll("li"))).toEqual(["12: UpscaleModelLoader"]);
        expect(container.querySelector(".openclaw-preflight-results [style]")).toBeNull();
    });

    it("makes the workflow well compact while a result is shown, and Clear empties it and brings the full size back", async () => {
        const container = await renderExplorer();
        const well = container.querySelector("#explorer-workflow");
        expect(well.classList.contains("is-compact")).toBe(false);
        await runPreflightWith(container, REPORT_BAD);
        expect(well.classList.contains("is-compact")).toBe(true);
        container.querySelector("#explorer-clear-btn").click();
        expect(well.value).toBe("");
        expect(well.classList.contains("is-compact")).toBe(false);
        const results = container.querySelector(".openclaw-preflight-results");
        expect(results.hidden).toBe(true);
        expect(results.children).toHaveLength(0);
    });

    it("reports invalid JSON inside the result block without calling the server", async () => {
        const container = await renderExplorer();
        container.querySelector("#explorer-workflow").value = "{not json";
        container.querySelector("#explorer-run-btn").click();
        const results = container.querySelector(".openclaw-preflight-results");
        expect(results.hidden).toBe(false);
        expect(results.textContent).toMatch(/^Invalid JSON: /);
        expect(runPreflight).not.toHaveBeenCalled();
    });
});

for (const { name, prefix, rules } of SHEETS) {
    describe(`Explorer rules (${name} sheet)`, () => {
        const token = (suffix) => `var(--${prefix}-${suffix})`;

        it("the page column rules of the old two-column layout are gone", () => {
            for (const selector of [`.${prefix}-explorer-page`, `.${prefix}-explorer-page > .${prefix}-page-title`, `.${prefix}-explorer-page > .${prefix}-explorer-layout`]) {
                expect(rules.filter((rule) => rule.selector === selector), selector).toHaveLength(0);
            }
        });

        it("the two-key switch and the view container", () => {
            expect(declarationsOf(rules, `.${prefix}-segmented-2`).get("grid-template-columns")).toBe("repeat(2, minmax(0, 1fr))");
            const view = declarationsOf(rules, `.${prefix}-explorer-view`);
            expect(view.get("display")).toBe("flex");
            expect(view.get("flex-direction")).toBe("column");
            expect(view.get("gap")).toBe("12px");
            expect(declarationsOf(rules, `.${prefix}-explorer-view[hidden]`).get("display")).toBe("none");
        });

        it("the status line is 11/14 secondary text", () => {
            const status = declarationsOf(rules, `.${prefix}-inventory-status`);
            expect(status.get("font-size")).toBe(token("font-xs"));
            expect(status.get("line-height")).toBe("14px");
            expect(status.get("color")).toBe(token("text-2"));
        });

        it("the inventory list is a recessed well of 232 px with its own scroll", () => {
            const list = declarationsOf(rules, `.${prefix}-inventory-list`);
            expect(list.get("height")).toBe("232px");
            expect(list.get("box-sizing")).toBe("border-box");
            expect(list.get("overflow-y")).toBe("auto");
            expect(list.get("padding")).toBe("10px 12px");
            expect(list.get("border-radius")).toBe("9px");
            expect(list.get("background")).toBe(token("well"));
            expect(list.get("box-shadow")).toBe(`inset 0 0 0 1px ${token("line-strong")}`);
            expect(list.get("display")).toBe("flex");
            expect(list.get("flex-direction")).toBe("column");
            expect(list.get("gap")).toBe("2px");
        });

        it("group headings are 12/16/600, rows 12/20 on one line, the more row 11/16 italic", () => {
            const group = declarationsOf(rules, `.${prefix}-inv-group`);
            expect(group.get("font-size")).toBe(token("font-sm"));
            expect(group.get("line-height")).toBe("16px");
            expect(group.get("font-weight")).toBe("600");
            expect(group.get("margin")).toBe("6px 0 2px");
            expect(declarationsOf(rules, `.${prefix}-inv-group:first-child`).get("margin-top")).toBe("0");
            const row = declarationsOf(rules, `.${prefix}-inv-item`);
            expect(row.get("font-size")).toBe(token("font-sm"));
            expect(row.get("line-height")).toBe("20px");
            expect(row.get("white-space")).toBe("nowrap");
            expect(row.get("text-overflow")).toBe("ellipsis");
            const more = declarationsOf(rules, `.${prefix}-inv-more`);
            expect(more.get("font-size")).toBe(token("font-xs"));
            expect(more.get("line-height")).toBe("16px");
            expect(more.get("font-style")).toBe("italic");
        });

        it("rows keep their height in the fixed-height list: the item and more rows do not shrink", () => {
            expect(declarationsOf(rules, `.${prefix}-inv-item`).get("flex")).toBe("none");
            expect(declarationsOf(rules, `.${prefix}-inv-more`).get("flex")).toBe("none");
        });

        it("the card note is 12/16 secondary text and the workflow well is 120 px, 72 px compact", () => {
            const note = declarationsOf(rules, `.${prefix}-card-note`);
            expect(note.get("margin")).toBe("0");
            expect(note.get("font-size")).toBe(token("font-sm"));
            expect(note.get("line-height")).toBe("16px");
            expect(note.get("color")).toBe(token("text-2"));
            expect(declarationsOf(rules, `.${prefix}-textarea-workflow`).get("height")).toBe("120px");
            expect(declarationsOf(rules, `.${prefix}-textarea-workflow.is-compact`).get("height")).toBe("72px");
        });

        it("the result is a surface-2 block with a gap of 12 px, hidden by the attribute", () => {
            const block = declarationsOf(rules, `.${prefix}-preflight-results`);
            expect(block.get("display")).toBe("flex");
            expect(block.get("flex-direction")).toBe("column");
            expect(block.get("gap")).toBe("12px");
            expect(block.get("padding")).toBe("12px");
            expect(block.get("border-radius")).toBe("10px");
            expect(block.get("background")).toBe(token("surface-2"));
            expect(block.has("box-shadow")).toBe(false);
            expect(declarationsOf(rules, `.${prefix}-preflight-results[hidden]`).get("display")).toBe("none");
        });

        it("the verdict is a 13/18/600 line with an 8 px dot in the tone colour", () => {
            const row = declarationsOf(rules, `.${prefix}-preflight-verdict-row`);
            expect(row.get("display")).toBe("flex");
            expect(row.get("align-items")).toBe("center");
            expect(row.get("gap")).toBe("10px");
            const verdict = declarationsOf(rules, `.${prefix}-preflight-verdict`);
            expect(verdict.get("flex")).toBe("1");
            expect(verdict.get("min-width")).toBe("0");
            expect(verdict.get("gap")).toBe("8px");
            expect(verdict.get("font-size")).toBe(token("font-md"));
            expect(verdict.get("line-height")).toBe("18px");
            expect(verdict.get("font-weight")).toBe("600");
            expect(declarationsOf(rules, `.${prefix}-preflight-verdict-error`).get("color")).toBe(token("tone-error-on-tint"));
            expect(declarationsOf(rules, `.${prefix}-preflight-verdict-ok`).get("color")).toBe(token("tone-ok-on-tint"));
            const dot = declarationsOf(rules, `.${prefix}-preflight-dot`);
            expect(dot.get("width")).toBe("8px");
            expect(dot.get("height")).toBe("8px");
            expect(dot.get("border-radius")).toBe("4px");
            expect(dot.get("background")).toBe("currentColor");
            // Board Explorer :89: the dot takes the tone colour itself while the text takes the on-tint ink.
            expect(declarationsOf(rules, `.${prefix}-preflight-verdict-ok .${prefix}-preflight-dot`).get("background")).toBe(token("tone-ok"));
            expect(declarationsOf(rules, `.${prefix}-preflight-verdict-error .${prefix}-preflight-dot`).get("background")).toBe(token("tone-error"));
        });

        it("sections are 6 px columns with a 12/16/600 heading, 12/18 lists indented 16 px and a small monospace hint", () => {
            expect(declarationsOf(rules, `.${prefix}-preflight-section`).get("gap")).toBe("6px");
            const heading = declarationsOf(rules, `.${prefix}-preflight-heading`);
            expect(heading.get("margin")).toBe("0");
            expect(heading.get("font-size")).toBe(token("font-sm"));
            expect(heading.get("line-height")).toBe("16px");
            expect(heading.get("font-weight")).toBe("600");
            const list = declarationsOf(rules, `.${prefix}-preflight-list`);
            expect(list.get("margin")).toBe("0");
            expect(list.get("padding")).toBe("0 0 0 16px");
            expect(list.get("font-size")).toBe(token("font-sm"));
            expect(list.get("line-height")).toBe("18px");
            expect(list.get("gap")).toBe("2px");
            const hint = declarationsOf(rules, `.${prefix}-preflight-hint`);
            expect(hint.get("font-family")).toBe(token("font-mono"));
            expect(hint.get("font-size")).toBe(token("font-xs"));
            expect(hint.get("line-height")).toBe("14px");
            const note = declarationsOf(rules, `.${prefix}-preflight-note`);
            expect(note.get("font-size")).toBe(token("font-xs"));
            expect(note.get("color")).toBe(token("text-2"));
        });
    });
}
