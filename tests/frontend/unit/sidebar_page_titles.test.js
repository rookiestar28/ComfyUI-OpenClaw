import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

// Every API call of the pages answers "not ok" with empty data: these tests read the markup the page draws first.
vi.mock("../../../web/openclaw_api.js", () => {
    const answer = async () => ({ ok: false, error: "unused", data: {} });
    const api = new Proxy(
        { _path: (path) => path },
        { get: (target, name) => (name in target ? target[name] : vi.fn(answer)) },
    );
    return { openclawApi: api };
});

const { ApprovalsTab } = await import("../../../web/tabs/approvals_tab.js");
const { LibraryTab } = await import("../../../web/tabs/library_tab.js");
const { PacksTab } = await import("../../../web/tabs/packs_tab.js");
const { ModelManagerTab } = await import("../../../web/tabs/model_manager_tab.js");
const { PngInfoTab } = await import("../../../web/tabs/png_info_tab.js");
const { jobMonitorTab } = await import("../../../web/tabs/job_monitor_tab.js");
const { PlannerTab } = await import("../../../web/tabs/planner_tab.js");
const { VariantsTab } = await import("../../../web/tabs/variants_tab.js");
const { RefinerTab } = await import("../../../web/tabs/refiner_tab.js");
const { ExplorerTab } = await import("../../../web/tabs/explorer_tab.js");

// Page titles: every page that has a board starts with one h2 page title (17/22/600), drawn from the board's own word.
// The old section header stays a section title (it is not restyled here).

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

beforeEach(() => {
    document.body.replaceChildren();
    localStorage.clear();
});

async function mount(tab) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    await tab.render(container);
    return container;
}

const PAGES = [
    ["Approvals", ApprovalsTab, "Approval Requests"],
    ["Library", LibraryTab, "Asset Library"],
    ["Packs", PacksTab, "Asset Packs"],
    ["Model Manager", ModelManagerTab, "Model Manager"],
    ["PNG Info", PngInfoTab, "PNG Info"],
    ["Jobs", jobMonitorTab, "Job Monitor"],
    ["Planner", PlannerTab, "Planner"],
    ["Variants", VariantsTab, "Variants"],
    ["Refiner", RefinerTab, "Refiner"],
    ["Explorer", ExplorerTab, "Explorer"],
];

describe("page titles", () => {
    for (const [name, tab, word] of PAGES) {
        it(`${name} draws exactly one h2 page title "${word}" and it comes before every other heading`, async () => {
            const container = await mount(tab);
            const titles = container.querySelectorAll("h2.openclaw-page-title");
            expect(titles).toHaveLength(1);
            expect(titles[0].textContent.trim()).toBe(word);
            expect(titles[0].getAttribute("style")).toBeNull();
            expect(container.querySelectorAll("h2")).toHaveLength(1);
            const headings = [...container.querySelectorAll("h1, h2, h3, h4, .openclaw-section-header, .openclaw-card-title")];
            expect(headings[0]).toBe(titles[0]);
        });
    }

    it("the page title is no longer a section header on the pages that had it as one", async () => {
        for (const [tab, word] of [[ApprovalsTab, "Approval Requests"], [LibraryTab, "Asset Library"], [PacksTab, "Asset Packs"], [ModelManagerTab, "Model Manager"], [PngInfoTab, "PNG Info"]]) {
            document.body.replaceChildren();
            const container = await mount(tab);
            const old = [...container.querySelectorAll(".openclaw-section-header")].filter((node) => node.textContent.trim() === word);
            expect(old, word).toHaveLength(0);
        }
    });

    it("the Planner and Variants section titles are card titles, not section headers", async () => {
        const planner = await mount(PlannerTab);
        expect([...planner.querySelectorAll(".openclaw-card-title")].map((node) => node.textContent.trim())).toEqual(["Generation Goal", "Plan Output"]);
        expect(planner.querySelector(".openclaw-section-header")).toBeNull();
        document.body.replaceChildren();
        const variants = await mount(VariantsTab);
        expect([...variants.querySelectorAll(".openclaw-card-title")].map((node) => node.textContent.trim())).toEqual(["Variants Configuration", "Resulting List"]);
        expect(variants.querySelector(".openclaw-section-header")).toBeNull();
    });

    it("the title is the first child of the scroll area on the pages with one", async () => {
        for (const tab of [PlannerTab, VariantsTab, RefinerTab]) {
            document.body.replaceChildren();
            const container = await mount(tab);
            const scroll = container.querySelector(".openclaw-scroll-area");
            expect(scroll.firstElementChild.classList.contains("openclaw-page-title")).toBe(true);
        }
    });

    it("Explorer wraps its title and its two panels in one page column", async () => {
        const container = await mount(ExplorerTab);
        const page = container.querySelector(".openclaw-explorer-page");
        expect(page.firstElementChild.classList.contains("openclaw-page-title")).toBe(true);
        expect(page.querySelector(":scope > .openclaw-explorer-layout")).not.toBeNull();
    });
});

for (const { name, prefix, rules } of SHEETS) {
    describe(`page title rules (${name} sheet)`, () => {
        it("a page title is 17/22/600 with the board tracking, no margin, in the primary ink", () => {
            const title = declarationsOf(rules, `.${prefix}-page-title`);
            expect(title.get("margin")).toBe("0");
            expect(title.get("font-size")).toBe("17px");
            expect(title.get("line-height")).toBe("22px");
            expect(title.get("font-weight")).toBe("600");
            expect(title.get("letter-spacing")).toBe("-0.01em");
            expect(title.get("color")).toBe(`var(--${prefix}-text-1)`);
            expect(title.get("overflow-wrap")).toBe("anywhere");
        });

        it("the Explorer page is a full-height column whose title is inset by the page padding", () => {
            const page = declarationsOf(rules, `.${prefix}-explorer-page`);
            expect(page.get("display")).toBe("flex");
            expect(page.get("flex-direction")).toBe("column");
            expect(page.get("height")).toBe("100%");
            expect(page.get("min-height")).toBe("0");
            expect(declarationsOf(rules, `.${prefix}-explorer-page > .${prefix}-page-title`).get("padding")).toBe("16px 16px 0");
            expect(declarationsOf(rules, `.${prefix}-explorer-page > .${prefix}-explorer-layout`).get("flex")).toBe("1 1 auto");
        });
    });
}
