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
const { settingsTab } = await import("../../../web/tabs/settings_tab.js");

// A page scrolls under the capsule, so its first content starts below the capsule at rest and a focused element scrolls
// fully clear of it. Exactly ONE scroller per page carries that clearance: nesting a second padded scroller would pad
// twice. The clearance is the capsule height (written by the controller, 96 px until it first measures) plus the page's
// own 16 px.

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
    ["Approvals", ApprovalsTab],
    ["Library", LibraryTab],
    ["Packs", PacksTab],
    ["Model Manager", ModelManagerTab],
    ["PNG Info", PngInfoTab],
    ["Jobs", jobMonitorTab],
    ["Planner", PlannerTab],
    ["Variants", VariantsTab],
    ["Refiner", RefinerTab],
    ["Explorer", ExplorerTab],
    ["Settings", settingsTab],
];

describe("page clearance: one padded scroller per page", () => {
    for (const [name, tab] of PAGES) {
        it(`${name} has exactly one scroll area, not nested in another`, async () => {
            const container = await mount(tab);
            const areas = container.querySelectorAll(".openclaw-scroll-area");
            expect(areas).toHaveLength(1);
            expect(areas[0].parentElement.closest(".openclaw-scroll-area")).toBeNull();
        });
    }
});

for (const { name, prefix, rules } of SHEETS) {
    describe(`page clearance rules (${name} sheet)`, () => {
        const clearance = `calc(var(--openclaw-chrome-height, 96px) + var(--${prefix}-space-lg))`;

        it("the scroll area pads its top by the capsule height plus 16 px and scrolls focus to the same clearance", () => {
            const area = declarationsOf(rules, `.${prefix}-scroll-area`);
            expect(area.get("padding")).toBe(`var(--${prefix}-space-lg)`);
            expect(area.get("padding-top")).toBe(clearance);
            expect(area.get("scroll-padding-top")).toBe(clearance);
        });

        it("the Parameter Lab page pads its top by the same clearance", () => {
            const lab = declarationsOf(rules, `.${prefix}-lab-container`);
            expect(lab.get("padding")).toBe("16px");
            expect(lab.get("padding-top")).toBe(clearance);
        });

        it("the Lab's inner scroller starts below its title block, so it carries no clearance of its own", () => {
            // CRITICAL: the page root pads the title block clear of the capsule and the scroller sits below that block. A
            // scroll-padding-top here would add the capsule height again to every focus scroll.
            expect(declarationsOf(rules, `.${prefix}-lab-main`).has("scroll-padding-top")).toBe(false);
        });
    });
}
