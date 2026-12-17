import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

const getApprovals = vi.fn();

vi.mock("../../../web/openclaw_api.js", () => ({
    openclawApi: {
        getCapabilities: vi.fn(async () => ({ ok: false })),
        fetch: vi.fn(async () => ({ ok: false })),
        getHistory: vi.fn(async () => ({ ok: false })),
        getApprovals: (...args) => getApprovals(...args),
        _path: vi.fn((path) => path),
    },
}));

const { ApprovalsTab } = await import("../../../web/tabs/approvals_tab.js");
const { jobMonitorTab } = await import("../../../web/tabs/job_monitor_tab.js");

// Board 06, Approvals and Jobs lists: the filter is a segmented control in a recessed track (the selected segment is
// marked by aria-pressed and the blue-ringed face, not by a green primary button), Refresh is a 32 px secondary button
// at the right of the same row, the items sit as surface-2 blocks inside one card, and a pending item offers Details,
// Reject and Approve in equal thirds with the primary at the right.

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

const REQUESTS = [
    { approval_id: "apr_7c21e0", template_id: "portrait_sdxl", status: "pending", inputs: { prompt: "p", seed: 7, steps: 20 }, requested_at: "2026-12-14T15:02:00Z", source: "discord" },
    { approval_id: "apr_41b9fa", template_id: "batch_upscale", status: "approved", inputs: { image: "a.png" }, requested_at: "2026-12-14T14:47:00Z", source: "" },
];

beforeEach(() => {
    document.body.replaceChildren();
    localStorage.clear();
    getApprovals.mockReset();
    getApprovals.mockResolvedValue({ ok: true, data: { approvals: REQUESTS } });
});

async function renderApprovals() {
    const container = document.createElement("div");
    document.body.appendChild(container);
    ApprovalsTab.render(container);
    await vi.waitFor(() => expect(container.querySelector("#apr-list .openclaw-list-item")).not.toBeNull());
    return container;
}

const texts = (nodes) => Array.from(nodes).map((node) => node.textContent.trim());

describe("Approvals filter", () => {
    it("is a labelled group of four segments in the old order, Pending selected", async () => {
        const container = await renderApprovals();
        const group = container.querySelector("#apr-filter-btns");
        expect(group.getAttribute("role")).toBe("group");
        expect(group.getAttribute("aria-label")).toBe("Filter");
        expect(group.classList.contains("openclaw-segmented")).toBe(true);
        const buttons = [...group.querySelectorAll("button[data-status]")];
        expect(buttons.map((button) => button.dataset.status)).toEqual(["pending", "approved", "rejected", ""]);
        expect(texts(buttons)).toEqual(["Pending", "Approved", "Rejected", "All"]);
        expect(buttons.map((button) => button.getAttribute("aria-pressed"))).toEqual(["true", "false", "false", "false"]);
        for (const button of buttons) {
            expect(button.classList.contains("openclaw-segment")).toBe(true);
            expect(button.classList.contains("openclaw-btn-primary"), `${button.dataset.status} is not a green primary`).toBe(false);
            expect(button.getAttribute("style")).toBeNull();
        }
        expect(group.getAttribute("style")).toBeNull();
    });

    it("moves aria-pressed with the click and asks for that status", async () => {
        const container = await renderApprovals();
        getApprovals.mockClear();
        container.querySelector('#apr-filter-btns button[data-status="rejected"]').click();
        const buttons = [...container.querySelectorAll("#apr-filter-btns button[data-status]")];
        expect(buttons.map((button) => button.getAttribute("aria-pressed"))).toEqual(["false", "false", "true", "false"]);
        expect(getApprovals).toHaveBeenCalledWith({ limit: 100, status: "rejected" });
        container.querySelector('#apr-filter-btns button[data-status=""]').click();
        expect([...container.querySelectorAll("#apr-filter-btns button[data-status]")].map((button) => button.getAttribute("aria-pressed"))).toEqual(["false", "false", "false", "true"]);
        expect(getApprovals).toHaveBeenLastCalledWith({ limit: 100 });
    });

    it("keeps Refresh as an ordinary button in the same row, without inline layout", async () => {
        const container = await renderApprovals();
        const row = container.querySelector("#apr-toolbar");
        expect(row.classList.contains("openclaw-filter-row")).toBe(true);
        expect(row.getAttribute("style")).toBeNull();
        const refresh = row.querySelector("#apr-refresh-btn");
        expect(refresh.textContent.trim()).toBe("Refresh");
        expect(refresh.getAttribute("style")).toBeNull();
        expect(row.children[0]).toBe(container.querySelector("#apr-filter-btns"));
        expect(row.lastElementChild).toBe(refresh);
    });
});

describe("Approvals items", () => {
    it("sit inside one list card, which the scroll area insets (no inline padding)", async () => {
        const container = await renderApprovals();
        const list = container.querySelector("#apr-list");
        expect(list.getAttribute("style")).toBeNull();
        const card = list.querySelector(":scope > .openclaw-list-card");
        expect(card).not.toBeNull();
        expect(card.querySelectorAll(":scope > .openclaw-list-item.openclaw-approval-item").length).toBe(2);
    });

    it("hold the title and id, the inputs line, the requested line and the status chip, with no inline styles", async () => {
        const item = (await renderApprovals()).querySelector(".openclaw-approval-item");
        expect(item.querySelector("[style]")).toBeNull();
        expect(item.getAttribute("style")).toBeNull();
        const head = item.querySelector(":scope > .openclaw-approval-head");
        const info = head.querySelector(".openclaw-approval-info");
        expect(info.querySelector(".openclaw-approval-title").firstChild.textContent.trim()).toBe("portrait_sdxl");
        expect(info.querySelector(".openclaw-approval-id").textContent).toBe("apr_7c21e0");
        expect(info.querySelector(".openclaw-approval-line").textContent).toContain("Inputs: prompt: p, seed: 7, +1 more");
        expect(info.querySelector(".openclaw-approval-meta").textContent).toContain("Requested:");
        expect(info.querySelector(".openclaw-approval-meta").textContent).toContain("via discord");
        expect(head.lastElementChild.className).toBe("openclaw-badge pending");
        expect(head.lastElementChild.textContent).toBe("Pending");
    });

    it("offer Details, Reject and Approve in that order for a pending item, with their hooks", async () => {
        const item = (await renderApprovals()).querySelector(".openclaw-approval-item");
        const actions = item.querySelector(":scope > .openclaw-approval-actions");
        const buttons = [...actions.querySelectorAll("button")];
        expect(texts(buttons)).toEqual(["Details", "Reject", "Approve"]);
        expect(buttons.map((button) => button.dataset.action)).toEqual(["details", "reject", "approve"]);
        expect(buttons.every((button) => button.dataset.id === "apr_7c21e0")).toBe(true);
        expect(buttons[1].classList.contains("openclaw-btn-danger")).toBe(true);
        expect(buttons[2].classList.contains("openclaw-btn-primary")).toBe(true);
        expect(actions.getAttribute("style")).toBeNull();
    });

    it("offer only Details for a request that is no longer pending", async () => {
        const items = (await renderApprovals()).querySelectorAll(".openclaw-approval-item");
        expect(texts(items[1].querySelectorAll(".openclaw-approval-actions button"))).toEqual(["Details"]);
    });
});

describe("Jobs list", () => {
    it("is the same list card, inside the page column that supplies the inset", async () => {
        localStorage.setItem("openclaw-job-monitor-jobs", JSON.stringify([
            { promptId: "abcdef0123456789abcdef", traceId: null, timeline: [], status: "pending", outputs: [], addedAt: 1 },
        ]));
        const container = document.createElement("div");
        document.body.appendChild(container);
        await jobMonitorTab.render(container);
        const list = container.querySelector("#openclaw-job-list");
        for (const name of ["openclaw-list-card", "moltbot-list-card"]) {
            expect(list.classList.contains(name), name).toBe(true);
        }
        expect(list.querySelector(":scope > .openclaw-job-row")).not.toBeNull();
        expect(list.parentElement.classList.contains("openclaw-jobs-page")).toBe(true);
    });
});

for (const { name, prefix, rules } of SHEETS) {
    describe(`Approvals and Jobs list rules (${name} sheet)`, () => {
        const token = (suffix) => `var(--${prefix}-${suffix})`;

        it("the filter row lines the track and Refresh up on one line", () => {
            const row = declarationsOf(rules, `.${prefix}-filter-row`);
            expect(row.get("display")).toBe("flex");
            expect(row.get("align-items")).toBe("center");
            expect(row.get("gap")).toBe("8px");
            expect(declarationsOf(rules, `.${prefix}-filter-row > .${prefix}-btn`).get("min-height")).toBe("32px");
        });

        it("the segmented track is the recessed seg track holding four equal columns", () => {
            const track = declarationsOf(rules, `.${prefix}-segmented`);
            expect(track.get("display")).toBe("grid");
            expect(track.get("grid-template-columns")).toBe("repeat(4, minmax(0, 1fr))");
            expect(track.get("gap")).toBe("3px");
            expect(track.get("padding")).toBe("3px");
            expect(track.get("border-radius")).toBe("10px");
            expect(track.get("background")).toBe(token("seg-track"));
            expect(track.get("box-shadow")).toBe(token("seg-track-shadow"));
            expect(track.get("flex")).toBe("1 1 auto");
            expect(track.get("min-width")).toBe("0");
        });

        it("a segment is a 32 px seg-key face and the selected one takes the ringed face at weight 600", () => {
            const segment = declarationsOf(rules, `.${prefix}-segment`);
            expect(segment.get("height")).toBe("32px");
            expect(segment.get("border-radius")).toBe("7px");
            expect(segment.get("background")).toBe(token("seg-face"));
            expect(segment.get("box-shadow")).toBe(token("seg-face-shadow"));
            expect(segment.get("color")).toBe(token("text-2"));
            expect(segment.get("font-weight")).toBe("500");
            const selected = declarationsOf(rules, `.${prefix}-segment[aria-pressed="true"]`);
            expect(selected.get("background")).toBe(token("seg-face-selected"));
            expect(selected.get("box-shadow")).toBe(token("seg-face-selected-shadow"));
            expect(selected.get("color")).toBe(token("text-1"));
            expect(selected.get("font-weight")).toBe("600");
            expect(declarationsOf(rules, `.${prefix}-segment:active:not(:disabled):not([aria-pressed="true"])`).get("box-shadow")).toBe(token("seg-track-shadow"));
            expect(declarationsOf(rules, `.${prefix}-segment:focus-visible`).get("outline")).toBe(`2px solid ${token("accent")}`);
        });

        it("the list card is surface 1 with radius 12, padding 16 and a 12 px gap", () => {
            const card = declarationsOf(rules, `.${prefix}-list-card`);
            expect(card.get("display")).toBe("flex");
            expect(card.get("flex-direction")).toBe("column");
            expect(card.get("gap")).toBe("12px");
            expect(card.get("padding")).toBe("16px");
            expect(card.get("border-radius")).toBe("12px");
            expect(card.get("background")).toBe(token("surface-1"));
            expect(declarationsOf(rules, `.${prefix}-list-card > .${prefix}-job-row`).get("margin-bottom")).toBe("0");
        });

        it("an approval item is a surface-2 block with radius 10, padding 12 and a 10 px gap", () => {
            const item = declarationsOf(rules, `.${prefix}-approval-item`);
            expect(item.get("display")).toBe("flex");
            expect(item.get("flex-direction")).toBe("column");
            expect(item.get("gap")).toBe("10px");
            expect(item.get("padding")).toBe("12px");
            expect(item.get("border-radius")).toBe("10px");
            expect(item.get("background")).toBe(token("surface-2"));
            const head = declarationsOf(rules, `.${prefix}-approval-head`);
            expect(head.get("display")).toBe("flex");
            expect(head.get("align-items")).toBe("flex-start");
            expect(head.get("gap")).toBe("10px");
            const info = declarationsOf(rules, `.${prefix}-approval-info`);
            expect(info.get("flex")).toBe("1 1 auto");
            expect(info.get("min-width")).toBe("0");
            expect(info.get("gap")).toBe("4px");
            expect(declarationsOf(rules, `.${prefix}-approval-head > .${prefix}-badge`).get("flex")).toBe("none");
        });

        it("the title is 13/600, the id 11 px, the lines 11 px with the requested line in the tertiary ink", () => {
            const title = declarationsOf(rules, `.${prefix}-approval-title`);
            expect(title.get("font-size")).toBe(token("font-md"));
            expect(title.get("font-weight")).toBe("600");
            expect(title.get("color")).toBe(token("text-1"));
            const id = declarationsOf(rules, `.${prefix}-approval-id`);
            expect(id.get("font-size")).toBe(token("font-xs"));
            expect(id.get("font-weight")).toBe("400");
            expect(id.get("color")).toBe(token("text-2"));
            expect(declarationsOf(rules, `.${prefix}-approval-line`).get("color")).toBe(token("text-2"));
            const lines = declarationsOf(rules, `.${prefix}-approval-line, .${prefix}-approval-meta`);
            expect(lines.get("font-size")).toBe(token("font-xs"));
            expect(lines.get("line-height")).toBe("14px");
            expect(declarationsOf(rules, `.${prefix}-approval-meta`).get("color")).toBe(token("text-3"));
        });

        it("the actions are three equal columns of 32 px buttons", () => {
            const actions = declarationsOf(rules, `.${prefix}-approval-actions`);
            expect(actions.get("display")).toBe("grid");
            expect(actions.get("grid-template-columns")).toBe("repeat(3, minmax(0, 1fr))");
            expect(actions.get("gap")).toBe("8px");
            expect(declarationsOf(rules, `.${prefix}-approval-actions > .${prefix}-btn`).get("min-height")).toBe("32px");
            // Board 06 (Jobs.dc.html:60): every `.btn` is 0 12 on the side.
            expect(declarationsOf(rules, `.${prefix}-approval-actions > .${prefix}-btn`).get("padding")).toBe("0 12px");
        });
    });
}

// Board 06 (Jobs.dc.html:43-:50): the title and the filter row sit directly on the page, in the same 16 px gap column
// as the list card. There is no band, no bottom rule and no extra padding around them.
describe("Approvals page header", () => {
    it("the title, the error box, the filter row and the list share one page column", async () => {
        const container = await renderApprovals();
        const page = container.querySelector(".openclaw-approvals-page");
        expect(page, "page column").not.toBeNull();
        expect(page.classList.contains("openclaw-scroll-area")).toBe(true);
        expect(page.firstElementChild.classList.contains("openclaw-page-title")).toBe(true);
        const children = [...page.children].map((node) => node.id || node.className.split(" ")[0]);
        expect(children).toEqual(["openclaw-page-title", "openclaw-error-box", "apr-toolbar", "apr-list"]);
        expect(page.querySelector("#apr-toolbar").parentElement).toBe(page);
    });

    it("no card or inline style wraps the title and the filter row", async () => {
        const container = await renderApprovals();
        const title = container.querySelector(".openclaw-page-title");
        expect(title.closest(".openclaw-card")).toBeNull();
        expect(title.parentElement.getAttribute("style")).toBeNull();
        expect(container.querySelector("#apr-list").classList.contains("openclaw-scroll-area")).toBe(false);
    });
});

for (const { name, prefix, rules } of SHEETS) {
    describe(`Approvals page header rules (${name} sheet)`, () => {
        it("the filter row sits flush in the page gap, as on the Asset Library page", () => {
            expect(declarationsOf(rules, `.${prefix}-approvals-page > .${prefix}-filter-row`).get("margin-top")).toBe("0");
        });
    });
}
