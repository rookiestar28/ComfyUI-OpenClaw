import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

vi.mock("../../../web/openclaw_api.js", () => ({
    openclawApi: {
        getCapabilities: vi.fn(async () => ({ ok: false })),
        fetch: vi.fn(async () => ({ ok: false })),
        getHistory: vi.fn(async () => ({ ok: false })),
        _path: vi.fn((path) => path),
    },
}));

const { jobMonitorTab } = await import("../../../web/tabs/job_monitor_tab.js");

// Board 06 job item: a surface block holding one header line (monospace id that stretches, a status chip, a 32 px remove
// button with a 44 px hit area) and the output thumbnails sharing one row equally. The e2e hooks `.openclaw-job-row` and
// `.openclaw-kv-val.ok` stay; the layout moves from inline styles into the shared sheets.

const JOBS = [
    {
        promptId: "abcdef0123456789abcdef",
        traceId: null,
        timeline: [],
        status: "completed",
        addedAt: 2,
        outputs: [
            { media_type: "images", view_url: "/view?filename=a.png", filename: "a.png" },
            { media_type: "images", view_url: "/view?filename=b.png", filename: "b.png" },
            { media_type: "text", content: "hello", filename: "t.txt" },
            { asset_api_required: true, asset_api_id: "x" },
        ],
    },
    { promptId: "zzzzzzzzzzzzzzzzzzzzzz", traceId: null, timeline: [], status: "error", outputs: [], addedAt: 1 },
    { promptId: "pppppppppppppppppppppp", traceId: null, timeline: [], status: "pending", outputs: [], addedAt: 0 },
];

beforeEach(() => {
    document.body.replaceChildren();
    localStorage.clear();
    localStorage.setItem("openclaw-job-monitor-jobs", JSON.stringify(JOBS));
});

async function renderTab() {
    const container = document.createElement("div");
    document.body.appendChild(container);
    await jobMonitorTab.render(container);
    return container;
}

describe("job row structure", () => {
    it("the row keeps its hook, takes no inline box styles and holds the header first", async () => {
        const row = (await renderTab()).querySelector(".openclaw-job-row");
        expect(row.classList.contains("moltbot-job-row")).toBe(true);
        expect(row.style.borderBottom).toBe("");
        expect(row.style.padding).toBe("");
        expect(row.firstElementChild.classList.contains("openclaw-job-header")).toBe(true);
        expect(row.firstElementChild.classList.contains("moltbot-job-header")).toBe(true);
        expect(row.firstElementChild.getAttribute("style")).toBeNull();
    });

    it("the header orders the monospace id, the status chip and the remove button", async () => {
        const header = (await renderTab()).querySelector(".openclaw-job-header");
        const [id, chip, remove] = header.children;
        expect(id.classList.contains("openclaw-job-id")).toBe(true);
        expect(id.classList.contains("moltbot-job-id")).toBe(true);
        expect(id.title).toBe("abcdef0123456789abcdef");
        expect(id.textContent).toBe("abcdef0123456789...");
        expect(id.getAttribute("style")).toBeNull();
        expect(chip.classList.contains("openclaw-chip")).toBe(true);
        expect(chip.classList.contains("moltbot-chip")).toBe(true);
        expect(remove.title).toBe("Remove");
        expect(remove.getAttribute("style")).toBeNull();
    });

    it("the status chip keeps its words and the e2e tone hooks", async () => {
        const container = await renderTab();
        const chips = [...container.querySelectorAll(".openclaw-job-row > .openclaw-job-header > .openclaw-chip")];
        expect(chips.map((chip) => chip.textContent)).toEqual(["completed", "error", "pending"]);
        expect(chips[0].classList.contains("openclaw-kv-val") && chips[0].classList.contains("ok")).toBe(true);
        expect(chips[1].classList.contains("openclaw-kv-val") && chips[1].classList.contains("error")).toBe(true);
        expect(chips[2].classList.contains("ok") || chips[2].classList.contains("error")).toBe(false);
    });

    it("the outputs share one equal grid and the tiles carry no fixed inline widths", async () => {
        const row = (await renderTab()).querySelector(".openclaw-job-row");
        const grid = row.querySelector(".openclaw-job-outputs");
        expect(grid.classList.contains("moltbot-job-outputs")).toBe(true);
        expect(grid.getAttribute("style")).toBeNull();
        const thumbs = [...grid.querySelectorAll("img")];
        expect(thumbs).toHaveLength(2);
        for (const thumb of thumbs) {
            expect(thumb.classList.contains("openclaw-job-thumb")).toBe(true);
            expect(thumb.classList.contains("moltbot-job-thumb")).toBe(true);
            expect(thumb.style.maxWidth).toBe("");
            expect(thumb.style.maxHeight).toBe("");
            expect(thumb.title).toMatch(/\.png$/);
        }
        for (const tile of grid.querySelectorAll(".openclaw-job-output-fallback")) {
            expect(tile.style.width).toBe("");
        }
    });
});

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

for (const { name, prefix, rules } of SHEETS) {
    describe(`job row rules (${name} sheet)`, () => {
        const row = `.${prefix}-job-row`;

        it("the row is a surface-2 block of radius 10 with padding 12 and a 10 px gap", () => {
            const rule = declarationsOf(rules, row);
            expect(rule.get("display")).toBe("flex");
            expect(rule.get("flex-direction")).toBe("column");
            expect(rule.get("gap")).toBe("10px");
            expect(rule.get("padding")).toBe("12px");
            expect(rule.get("border-radius")).toBe("10px");
            expect(rule.get("background")).toBe(`var(--${prefix}-surface-2)`);
            expect(rule.get("margin-bottom")).toBe("8px");
        });

        it("the header is one centred line with a 10 px gap and the id stretches in monospace", () => {
            const header = declarationsOf(rules, `.${prefix}-job-header`);
            expect(header.get("display")).toBe("flex");
            expect(header.get("align-items")).toBe("center");
            expect(header.get("gap")).toBe("10px");
            const id = declarationsOf(rules, `.${prefix}-job-id`);
            expect(id.get("flex")).toBe("1 1 auto");
            expect(id.get("min-width")).toBe("0");
            expect(id.get("font-family")).toBe(`var(--${prefix}-font-mono)`);
            expect(id.get("font-size")).toBe(`var(--${prefix}-font-sm)`);
            expect(id.get("font-weight")).toBe("500");
            expect(id.get("line-height")).toBe("16px");
            expect(id.get("overflow")).toBe("hidden");
            expect(id.get("text-overflow")).toBe("ellipsis");
        });

        it("the status chip takes its tone from the job state and beats the plain value colour", () => {
            const ok = declarationsOf(rules, `${row} .${prefix}-chip.ok`);
            expect(ok.get("background")).toContain(`var(--${prefix}-tone-ok)`);
            expect(ok.get("color")).toBe(`var(--${prefix}-tone-ok-on-tint)`);
            const error = declarationsOf(rules, `${row} .${prefix}-chip.error`);
            expect(error.get("background")).toContain(`var(--${prefix}-tone-error)`);
            expect(error.get("color")).toBe(`var(--${prefix}-tone-error-on-tint)`);
            expect(declarationsOf(rules, `${row} .${prefix}-chip`).get("flex")).toBe("none");
        });

        it("the remove button is 32 px with a 44 px hit area from an inset pseudo-element", () => {
            expect(declarationsOf(rules, `${row} .${prefix}-btn-icon`).get("position")).toBe("relative");
            expect(declarationsOf(rules, `${row} .${prefix}-btn-icon`).get("flex")).toBe("none");
            const hit = declarationsOf(rules, `${row} .${prefix}-btn-icon::after`);
            expect(hit.get("content")).toBe('""');
            expect(hit.get("position")).toBe("absolute");
            expect(hit.get("inset")).toBe("-6px");
        });

        it("the outputs are three equal columns of thumbnails with a square ratio", () => {
            const grid = declarationsOf(rules, `.${prefix}-job-outputs`);
            expect(grid.get("display")).toBe("grid");
            expect(grid.get("grid-template-columns")).toBe("repeat(3, minmax(0, 1fr))");
            expect(grid.get("gap")).toBe("8px");
            const thumb = declarationsOf(rules, `.${prefix}-job-thumb`);
            expect(thumb.get("width")).toBe("100%");
            expect(thumb.get("aspect-ratio")).toBe("1 / 1");
            expect(thumb.get("object-fit")).toBe("cover");
            expect(thumb.get("border-radius")).toBe("9px");
            expect(thumb.get("cursor")).toBe("pointer");
            expect(declarationsOf(rules, `.${prefix}-job-output-text`).get("grid-column")).toBe("1 / -1");
            expect(declarationsOf(rules, `.${prefix}-job-output-text-file`).get("grid-column")).toBe("1 / -1");
        });
    });
}
