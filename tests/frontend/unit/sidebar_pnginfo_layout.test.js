import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

const { apiMock } = vi.hoisted(() => ({ apiMock: { parsePngInfo: vi.fn() } }));
vi.mock("../../../web/openclaw_api.js", () => ({ openclawApi: apiMock }));

import { PngInfoTab } from "../../../web/tabs/png_info_tab.js";

// Board 03 frame A, the PNG Info page: a title with its description, two equal 340 px columns (the drop zone as a
// centred stack ending in Choose Image, and the Preview card with the status chip at the right of its header), then
// the Prompt and Negative prompt cards with Copy opposite the label, then the Parameters grid. The page is a plain
// column (no card around it); the upload and preview block stays the first child of the scroll area.

const core = parseCssRules(readRepoFile("web/styles/openclaw_core.css"));

function declarationsOf(selector, media = "") {
    const found = core.filter((rule) => rule.selector === selector && rule.media === media);
    expect(found.length, `rule ${selector}`).toBeGreaterThan(0);
    const merged = new Map();
    for (const rule of found) for (const [property, value] of rule.declarations) merged.set(property, value);
    return merged;
}

const RESULT = {
    ok: true,
    data: {
        source: "a1111",
        info: "A1111 metadata detected.",
        parameters: { positive_prompt: "portrait lighting", negative_prompt: "lowres", Steps: "30", Sampler: "DPM++ 2M Karras", Seed: "1284503371", Size: "832 x 1216" },
        items: { workflow: { nodes: [] } },
    },
};

async function mountWithResult() {
    apiMock.parsePngInfo.mockResolvedValue(RESULT);
    const container = document.createElement("div");
    document.body.appendChild(container);
    PngInfoTab.render(container);
    const input = container.querySelector("#pnginfo-file-input");
    Object.defineProperty(input, "files", { configurable: true, value: [new File(["x"], "meta.png", { type: "image/png" })] });
    input.dispatchEvent(new Event("change"));
    await vi.waitFor(() => expect(container.querySelector("#pnginfo-summary-card").textContent).toContain("1284503371"));
    return container;
}

beforeEach(() => {
    document.body.replaceChildren();
    apiMock.parsePngInfo.mockReset();
    globalThis.FileReader = class {
        readAsDataURL(file) {
            this.result = `data:${file.type};base64,ZmFrZQ==`;
            queueMicrotask(() => this.onload?.());
        }
    };
});

describe("PNG Info markup", () => {
    it("the first child of the scroll area is a plain page column, not a card, and keeps the upload and preview block", () => {
        const container = document.createElement("div");
        PngInfoTab.render(container);
        const page = container.querySelector(".openclaw-scroll-area").firstElementChild;
        expect(page.classList.contains("openclaw-pnginfo-page")).toBe(true);
        expect(page.classList.contains("openclaw-card")).toBe(false);
        expect(page.querySelector("#pnginfo-dropzone")).not.toBeNull();
        expect(page.querySelector("#pnginfo-preview-image")).not.toBeNull();
    });

    it("the title and the description line come first, in one block, before the two columns", () => {
        const container = document.createElement("div");
        PngInfoTab.render(container);
        const page = container.querySelector(".openclaw-pnginfo-page");
        const head = page.firstElementChild;
        expect(head.classList.contains("openclaw-pnginfo-head")).toBe(true);
        expect(head.children[0].matches("h2.openclaw-page-title")).toBe(true);
        expect(head.children[1].textContent.trim()).toBe("Read-only metadata inspection only. This tab does not send prompt data into other tabs or workflows.");
        expect(head.children).toHaveLength(2);
        expect(page.lastElementChild.classList.contains("openclaw-pnginfo-top")).toBe(true);
        expect(page.querySelectorAll(":scope > .openclaw-note")).toHaveLength(0);
    });

    it("the drop zone is a stack: upload icon, title, hint, then the primary Choose Image at the normal size", () => {
        const container = document.createElement("div");
        PngInfoTab.render(container);
        const zone = container.querySelector("#pnginfo-dropzone");
        const visible = [...zone.children].filter((node) => node.id !== "pnginfo-file-input");
        expect(visible.map((node) => node.tagName === "svg" ? "svg" : node.className.split(" ")[0])).toEqual([
            "svg", "openclaw-pnginfo-dropzone-title", "openclaw-pnginfo-dropzone-copy", "openclaw-pnginfo-dropzone-actions",
        ]);
        const icon = visible[0];
        expect(icon.getAttribute("aria-hidden")).toBe("true");
        expect(icon.getAttribute("width")).toBe("28");
        const choose = zone.querySelector("#pnginfo-select-btn");
        expect(choose.textContent).toBe("Choose Image");
        expect(choose.classList.contains("openclaw-btn-primary")).toBe(true);
        expect(choose.classList.contains("openclaw-btn-sm")).toBe(false);
        expect(zone.getAttribute("role")).toBe("button");
    });

    it("the Preview header has the label at the left and the status chip at the right, with no inline spacing styles", () => {
        const container = document.createElement("div");
        PngInfoTab.render(container);
        const header = container.querySelector(".openclaw-pnginfo-preview-card > .openclaw-pnginfo-card-header");
        expect(header.children[0].textContent).toBe("Preview");
        expect(header.children[1].id).toBe("pnginfo-status");
        expect(container.querySelectorAll(".openclaw-section-header[style]")).toHaveLength(0);
    });

    it("the card blocks, the Copy buttons and the Parameters grid keep their words and hooks", async () => {
        const container = await mountWithResult();
        const cards = [...container.querySelectorAll("#pnginfo-positive > .openclaw-card, #pnginfo-negative > .openclaw-card")];
        expect(cards).toHaveLength(2);
        for (const card of cards) {
            expect(card.classList.contains("openclaw-pnginfo-card")).toBe(true);
            const header = card.firstElementChild;
            expect(header.classList.contains("openclaw-pnginfo-card-header")).toBe(true);
            expect(header.lastElementChild.textContent).toBe("Copy");
            // Board 03 (Shell.dc.html): its only .btn rule is `height:28px; padding:0 10px` (:15) and the Copy buttons at :85/:89
            // use that class with only a colour inline, so Copy is the 28 px small button. Only Choose Image is 32 (inline, :72).
            expect(header.lastElementChild.classList.contains("openclaw-btn-sm")).toBe(true);
            expect(header.lastElementChild.classList.contains("openclaw-btn")).toBe(true);
            expect(header.querySelector(".openclaw-section-header[style]")).toBeNull();
        }
        expect(cards.map((card) => card.querySelector(".openclaw-section-header").textContent)).toEqual(["Prompt", "Negative Prompt"]);
        const summary = container.querySelector("#pnginfo-summary-card");
        expect(summary.classList.contains("openclaw-pnginfo-card")).toBe(true);
        expect(summary.querySelector(".openclaw-section-header").textContent).toBe("Parameters");
        expect(summary.querySelector(".openclaw-section-header[style]")).toBeNull();
        const keys = [...summary.querySelectorAll(".openclaw-pnginfo-grid-key")].map((node) => node.textContent);
        expect(keys).toEqual(["Source", "Steps", "Sampler", "Seed", "Size"]);
    });

    it("the Seed value is the one monospace value, marked with a data attribute", async () => {
        const container = await mountWithResult();
        const marked = [...container.querySelectorAll(".openclaw-pnginfo-grid-value[data-mono]")];
        expect(marked.map((node) => node.textContent)).toEqual(["1284503371"]);
    });
});

describe("PNG Info rules (core sheet)", () => {
    it("the page is a 16 px column and the head stacks title and description 4 px apart", () => {
        const page = declarationsOf(".openclaw-pnginfo-page");
        expect(page.get("display")).toBe("flex");
        expect(page.get("flex-direction")).toBe("column");
        expect(page.get("gap")).toBe("16px");
        expect(page.has("background")).toBe(false);
        const head = declarationsOf(".openclaw-pnginfo-head");
        expect(head.get("display")).toBe("flex");
        expect(head.get("flex-direction")).toBe("column");
        expect(head.get("gap")).toBe("4px");
        const description = declarationsOf(".openclaw-pnginfo-head > .openclaw-note");
        expect(description.get("padding")).toBe("0");
        expect(description.get("background")).toBe("none");
        expect(description.get("font-size")).toBe("var(--openclaw-font-md)");
        expect(description.get("line-height")).toBe("18px");
        expect(description.get("color")).toBe("var(--openclaw-text-2)");
    });

    it("the two columns are equal, 12 px apart, and both blocks are 340 px tall", () => {
        const top = declarationsOf(".openclaw-pnginfo-top");
        expect(top.get("grid-template-columns")).toBe("repeat(2, minmax(0, 1fr))");
        expect(top.get("gap")).toBe("12px");
        expect(top.get("margin-top")).toBe("0");
        for (const selector of [".openclaw-pnginfo-dropzone", ".openclaw-pnginfo-preview-card"]) {
            const block = declarationsOf(selector);
            expect(block.get("height"), selector).toBe("340px");
            expect(block.get("box-sizing"), selector).toBe("border-box");
        }
    });

    it("the drop zone is a well with a hairline ring and a centred stack, with no dashed border", () => {
        const zone = declarationsOf(".openclaw-pnginfo-dropzone");
        expect(zone.get("background")).toBe("var(--openclaw-well)");
        expect(zone.get("box-shadow")).toBe("inset 0 0 0 1px var(--openclaw-line-strong)");
        expect(zone.get("border")).toBe("0");
        expect(zone.get("align-items")).toBe("center");
        expect(zone.get("justify-content")).toBe("center");
        expect(zone.get("text-align")).toBe("center");
        expect(zone.get("gap")).toBe("10px");
        expect(zone.get("padding")).toBe("16px");
        const active = declarationsOf(".openclaw-pnginfo-dropzone:hover, .openclaw-pnginfo-dropzone:focus-visible, .openclaw-pnginfo-dropzone.is-dragover");
        expect(active.get("box-shadow")).toBe("inset 0 0 0 1.5px var(--openclaw-accent-ink)");
        expect(active.has("transform")).toBe(false);
    });

    it("the drop zone title is 14/600 and the hint 12/16 in the secondary ink", () => {
        const title = declarationsOf(".openclaw-pnginfo-dropzone-title");
        expect(title.get("font-size")).toBe("var(--openclaw-font-lg)");
        expect(title.get("line-height")).toBe("20px");
        expect(title.get("font-weight")).toBe("600");
        const hint = declarationsOf(".openclaw-pnginfo-dropzone-copy");
        expect(hint.get("font-size")).toBe("var(--openclaw-font-sm)");
        expect(hint.get("line-height")).toBe("16px");
        expect(hint.get("color")).toBe("var(--openclaw-text-2)");
        expect(declarationsOf(".openclaw-pnginfo-dropzone > svg").get("color")).toBe("var(--openclaw-text-3)");
    });

    it("the cards are padded 16 with a 12 px gap; the card header is a centred row", () => {
        for (const selector of [".openclaw-pnginfo-card", ".openclaw-pnginfo-preview-card"]) {
            const card = declarationsOf(selector);
            expect(card.get("padding"), selector).toBe("16px");
            expect(card.get("gap"), selector).toBe("12px");
        }
        // The Preview card also carries the legacy `moltbot-card` twin, whose 12 px padding ties with a one-class rule.
        const preview = declarationsOf(".openclaw-card.openclaw-pnginfo-preview-card");
        expect(preview.get("padding")).toBe("16px");
        expect(preview.get("gap")).toBe("12px");
        const header = declarationsOf(".openclaw-pnginfo-card-header");
        expect(header.get("align-items")).toBe("center");
        expect(header.get("justify-content")).toBe("space-between");
        const label = declarationsOf(".openclaw-pnginfo-card-header > .openclaw-section-header");
        expect(label.get("margin")).toBe("0");
        expect(label.get("border-bottom")).toBe("0");
        expect(label.get("padding-bottom")).toBe("0");
    });

    it("the status is a 20 px chip with a dot, tinted by state, and Copy takes the light blue ink", () => {
        const chip = declarationsOf(".openclaw-pnginfo-card-header > .openclaw-status");
        expect(chip.get("display")).toBe("inline-flex");
        expect(chip.get("height")).toBe("20px");
        expect(chip.get("padding")).toBe("0 8px");
        expect(chip.get("border-radius")).toBe("10px");
        expect(chip.get("font-size")).toBe("var(--openclaw-font-xs)");
        expect(declarationsOf(".openclaw-pnginfo-card-header > .openclaw-status::before").get("width")).toBe("6px");
        expect(declarationsOf(".openclaw-pnginfo-card-header > .openclaw-status.ok").get("color")).toBe("var(--openclaw-tone-ok-on-tint)");
        expect(declarationsOf(".openclaw-pnginfo-card-header > .openclaw-status.error").get("color")).toBe("var(--openclaw-tone-error-on-tint)");
        expect(declarationsOf(".openclaw-pnginfo-card-header > .openclaw-btn").get("color")).toBe("var(--openclaw-accent-ink-raised)");
    });

    it("the empty preview is a quiet picture slot and the loaded image fills the card", () => {
        const slot = declarationsOf(".openclaw-pnginfo-preview-card > .openclaw-empty-state");
        expect(slot.get("flex")).toBe("1 1 auto");
        expect(slot.get("border")).toBe("0");
        expect(slot.get("border-radius")).toBe("9px");
        expect(slot.get("font-size")).toBe("var(--openclaw-font-xs)");
        const image = declarationsOf(".openclaw-pnginfo-preview-image");
        expect(image.get("flex")).toBe("1 1 auto");
        expect(image.get("min-height")).toBe("0");
        expect(image.get("object-fit")).toBe("contain");
    });

    it("the prompts stack in one column 12 px apart and the prompt text is a 12/18 monospace well with a 9 px corner", () => {
        const prompts = declarationsOf(".openclaw-pnginfo-prompts");
        expect(prompts.get("grid-template-columns")).toBe("minmax(0, 1fr)");
        expect(prompts.get("gap")).toBe("12px");
        const pre = declarationsOf(".openclaw-pnginfo-pre");
        expect(pre.get("font-size")).toBe("var(--openclaw-font-sm)");
        expect(pre.get("line-height")).toBe("18px");
        expect(pre.get("border-radius")).toBe("9px");
        expect(pre.get("padding")).toBe("12px");
        expect(pre.get("color")).toBe("var(--openclaw-text-1)");
        expect(declarationsOf(".openclaw-pnginfo-pre-prompt").get("min-height")).toBe("0");
    });

    it("the page template's prompts grid and summary card outrank the legacy twin rules that tie with a one-class rule", () => {
        // Both elements are in the page template, so they carry the legacy twins (moltbot-grid-2, moltbot-card) at mount.
        const prompts = declarationsOf(".openclaw-grid-2.openclaw-pnginfo-prompts");
        expect(prompts.get("grid-template-columns")).toBe("minmax(0, 1fr)");
        expect(prompts.get("gap")).toBe("12px");
        const summary = declarationsOf(".openclaw-card.openclaw-pnginfo-card");
        expect(summary.get("padding")).toBe("16px");
        expect(summary.get("gap")).toBe("12px");
    });

    it("the Parameters grid is a 120 px key column and a value column with plain rows", () => {
        const grid = declarationsOf(".openclaw-pnginfo-grid");
        expect(grid.get("grid-template-columns")).toBe("120px minmax(0, 1fr)");
        expect(grid.get("row-gap")).toBe("8px");
        expect(grid.get("font-size")).toBe("var(--openclaw-font-sm)");
        expect(grid.get("line-height")).toBe("16px");
        expect(declarationsOf(".openclaw-pnginfo-grid-row").get("display")).toBe("contents");
        expect(declarationsOf(".openclaw-pnginfo-grid-key").get("color")).toBe("var(--openclaw-text-3)");
        expect(declarationsOf(".openclaw-pnginfo-grid-value").get("color")).toBe("var(--openclaw-text-1)");
        expect(declarationsOf(".openclaw-pnginfo-grid-value[data-mono]").get("font-family")).toBe("var(--openclaw-font-mono)");
    });
});
