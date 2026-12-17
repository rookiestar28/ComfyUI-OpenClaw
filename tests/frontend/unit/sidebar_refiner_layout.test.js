import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

vi.mock("../../../web/openclaw_api.js", () => ({
    openclawApi: {
        getCapabilities: vi.fn(async () => ({ ok: false })),
        fetch: vi.fn(async () => ({ ok: false })),
        supportsAssistStreaming: vi.fn(async () => false),
        runRefiner: vi.fn(async () => ({ ok: false, error: "unused" })),
        runRefinerStream: vi.fn(async () => ({ ok: false, error: "unused" })),
        _path: vi.fn((path) => path),
    },
}));

const { RefinerTab } = await import("../../../web/tabs/refiner_tab.js");

// Board 07, Refiner: three form cards (card title 14/600, no underline), the source image as one recessed field with the
// preview thumbnail inside it at the right, fixed-size wells (monospace for prompts, regular type for the goal), the
// running state as a raised block with a ring, the stage and elapsed lines, a Running chip, the live preview and a lone
// Cancel at the right, and Refine Prompts lone at the right.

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
});

function render() {
    const container = document.createElement("div");
    document.body.appendChild(container);
    RefinerTab.render(container);
    return container;
}

describe("Refiner structure", () => {
    it("holds three form cards with card titles and no underlined section header", () => {
        const container = render();
        const cards = [...container.querySelectorAll(".openclaw-card")];
        expect(cards).toHaveLength(3);
        for (const card of cards) expect(card.classList.contains("openclaw-card-form")).toBe(true);
        expect([...container.querySelectorAll(".openclaw-card-title")].map((node) => node.textContent.trim())).toEqual(["Source Context", "Goal / Issue", "Refinement"]);
        expect(container.querySelector(".openclaw-section-header")).toBeNull();
    });

    it("draws the source image as one field holding the file input and the preview thumbnail", () => {
        const container = render();
        const field = container.querySelector(".openclaw-file-field");
        const input = field.querySelector("#refiner-img-upload");
        const thumb = field.querySelector("#refiner-img-preview");
        expect(input.type).toBe("file");
        expect(input.getAttribute("accept")).toBe("image/png, image/jpeg");
        expect(input.classList.contains("openclaw-input")).toBe(true);
        expect(thumb.classList.contains("openclaw-file-thumb")).toBe(true);
        expect(thumb.hidden).toBe(true);
        expect(field.getAttribute("style")).toBeNull();
        expect(thumb.getAttribute("style")).toBeNull();
        expect(input.getAttribute("style")).toBeNull();
    });

    it("shows the thumbnail once a file has been read, and not before", async () => {
        const container = render();
        const input = container.querySelector("#refiner-img-upload");
        const thumb = container.querySelector("#refiner-img-preview");
        const file = new File([new Uint8Array([137, 80, 78, 71])], "sample.png", { type: "image/png" });
        Object.defineProperty(input, "files", { value: [file], configurable: true });
        input.onchange();
        await vi.waitFor(() => expect(thumb.hidden).toBe(false));
        expect(thumb.src.startsWith("data:image/png")).toBe(true);
    });

    it("keeps the wells fixed in size, with the goal in regular type, and no inline styles on them", () => {
        const container = render();
        for (const id of ["refiner-orig-pos", "refiner-orig-neg", "refiner-new-pos", "refiner-new-neg", "refiner-issue", "refiner-stream-preview"]) {
            const well = container.querySelector(`#${id}`);
            expect(well.classList.contains("openclaw-textarea-fixed"), `${id} fixed`).toBe(true);
            expect(well.getAttribute("style"), `${id} inline style`).toBeNull();
        }
        expect(container.querySelector("#refiner-issue").classList.contains("openclaw-textarea-text")).toBe(true);
        expect(container.querySelector("#refiner-orig-pos").classList.contains("openclaw-textarea-text")).toBe(false);
        expect(container.querySelector("#refiner-orig-neg").getAttribute("rows")).toBe("2");
        expect(container.querySelector("#refiner-issue").getAttribute("placeholder")).toBe("What's wrong? or What to change?");
        expect(container.querySelector("#refiner-stream-preview").readOnly).toBe(true);
    });

    it("sizes the wells by the board: the originals keep their row counts; goal 72, new positive 92, new negative 56", () => {
        const container = render();
        const has = (id, name) => container.querySelector(`#${id}`).classList.contains(name);
        expect(has("refiner-issue", "openclaw-textarea-compact")).toBe(true);
        expect(has("refiner-issue", "openclaw-textarea-sm")).toBe(false);
        expect(has("refiner-new-pos", "openclaw-textarea-out")).toBe(true);
        expect(has("refiner-new-pos", "openclaw-textarea-md")).toBe(false);
        expect(has("refiner-new-neg", "openclaw-textarea-out-short")).toBe(true);
        for (const id of ["refiner-orig-pos", "refiner-orig-neg"]) {
            for (const name of ["openclaw-textarea-compact", "openclaw-textarea-out", "openclaw-textarea-out-short", "openclaw-textarea-sm", "openclaw-textarea-md"]) {
                expect(has(id, name), `${id} ${name}`).toBe(false);
            }
        }
    });

    it("lays the running state out as head, label, preview well and a lone Cancel", () => {
        const container = render();
        const block = container.querySelector("#refiner-loading");
        expect(block.classList.contains("openclaw-progress-block")).toBe(true);
        expect(block.style.display).toBe("none");
        const [head, label, preview, actions] = block.children;
        expect(head.classList.contains("openclaw-progress-head")).toBe(true);
        expect(head.children[0].classList.contains("openclaw-progress-ring")).toBe(true);
        const text = head.children[1];
        expect(text.classList.contains("openclaw-progress-text")).toBe(true);
        expect(text.querySelector("#refiner-stage").textContent).toBe("Preparing request...");
        expect(text.querySelector("#refiner-elapsed").textContent).toBe("Elapsed: 0s");
        expect(head.children[2].className).toBe("openclaw-chip openclaw-chip-info");
        expect(head.children[2].textContent).toBe("Running");
        expect(label.textContent).toBe("Live Preview (best effort)");
        expect(label.classList.contains("openclaw-progress-label")).toBe(true);
        expect(preview.id).toBe("refiner-stream-preview");
        expect(actions.classList.contains("openclaw-actions-end")).toBe(true);
        const cancel = actions.querySelector("#refiner-cancel-btn");
        expect(cancel.textContent).toBe("Cancel");
        expect(cancel.getAttribute("style")).toBeNull();
        expect(block.querySelectorAll("[style]")).toHaveLength(0);
    });

    it("puts Refine Prompts alone at the right, still primary, and leaves no inline style element behind", () => {
        const container = render();
        const row = container.querySelector("#refiner-run-btn").parentElement;
        expect(row.classList.contains("openclaw-actions-end")).toBe(true);
        expect(row.children).toHaveLength(1);
        expect(container.querySelector("#refiner-run-btn").className).toBe("openclaw-btn openclaw-btn-primary");
        expect(container.querySelector("style")).toBeNull();
    });
});

for (const { name, prefix, rules } of SHEETS) {
    describe(`Refiner rules (${name} sheet)`, () => {
        const token = (suffix) => `var(--${prefix}-${suffix})`;

        it("a form card has padding 16 and a 12 px gap; its title is 14/600 without an underline", () => {
            const card = declarationsOf(rules, `.${prefix}-card-form`);
            expect(card.get("padding")).toBe("16px");
            expect(card.get("gap")).toBe("12px");
            const title = declarationsOf(rules, `.${prefix}-card-title`);
            expect(title.get("margin")).toBe("0");
            expect(title.get("font-size")).toBe(token("font-lg"));
            expect(title.get("line-height")).toBe("20px");
            expect(title.get("font-weight")).toBe("600");
            expect(title.get("color")).toBe(token("text-1"));
            expect(title.has("border-bottom")).toBe(false);
        });

        it("labels in a form card are 12/16/500 in the primary ink above a 6 px gap", () => {
            expect(declarationsOf(rules, `.${prefix}-card-form .${prefix}-input-group`).get("gap")).toBe("6px");
            const label = declarationsOf(rules, `.${prefix}-card-form .${prefix}-label`);
            expect(label.get("color")).toBe(token("text-1"));
            expect(label.get("line-height")).toBe("16px");
        });

        it("the file field positions a 40 px thumbnail inside the well, 6 px from the top and right", () => {
            expect(declarationsOf(rules, `.${prefix}-file-field`).get("position")).toBe("relative");
            const thumb = declarationsOf(rules, `.${prefix}-file-thumb`);
            expect(thumb.get("position")).toBe("absolute");
            expect(thumb.get("top")).toBe("6px");
            expect(thumb.get("right")).toBe("6px");
            expect(thumb.get("width")).toBe("40px");
            expect(thumb.get("height")).toBe("40px");
            expect(thumb.get("border-radius")).toBe("9px");
            expect(thumb.get("object-fit")).toBe("cover");
            expect(thumb.get("pointer-events")).toBe("none");
            expect(declarationsOf(rules, `.${prefix}-file-field > input[type="file"].${prefix}-input`).get("padding-right")).toBe("56px");
        });

        it("fixed wells do not resize; the goal well uses the page font", () => {
            expect(declarationsOf(rules, `.${prefix}-textarea-fixed`).get("resize")).toBe("none");
            expect(declarationsOf(rules, `.${prefix}-textarea-text`).get("font-family")).toBe("inherit");
            expect(declarationsOf(rules, `.${prefix}-stream-preview`).get("min-height")).toBe("72px");
        });

        it("the goal well is a 72 px fixed box", () => {
            const goal = declarationsOf(rules, `.${prefix}-textarea-compact`);
            expect(goal.get("height")).toBe("72px");
            expect(goal.get("min-height")).toBe("72px");
        });

        it("the thumbnail ring is the 8 % line (board: inset 0 0 0 1px rgba(255,255,255,.08)), defined for both themes", () => {
            expect(declarationsOf(rules, `.${prefix}-file-thumb`).get("box-shadow")).toBe(`inset 0 0 0 1px ${token("line-thumb")}`);
        });

        it("a monospace well is set at 12/18 and a regular-type well at 12/16 (board wells: 12/18 mono, fields 12/16)", () => {
            expect(declarationsOf(rules, `.${prefix}-textarea`).get("line-height")).toBe("18px");
            expect(declarationsOf(rules, `.${prefix}-textarea-text`).get("line-height")).toBe("16px");
        });

        it("the live preview text is in the secondary ink", () => {
            expect(declarationsOf(rules, `.${prefix}-stream-preview`).get("color")).toBe(token("text-2"));
        });

        it("the progress block is a surface-2 block with radius 10, padding 12 and 10 px between its parts", () => {
            const block = declarationsOf(rules, `.${prefix}-progress-block`);
            expect(block.get("padding")).toBe("12px");
            expect(block.get("border-radius")).toBe("10px");
            expect(block.get("background")).toBe(token("surface-2"));
            expect(declarationsOf(rules, `.${prefix}-progress-block > * + *`).get("margin-top")).toBe("10px");
            const head = declarationsOf(rules, `.${prefix}-progress-head`);
            expect(head.get("display")).toBe("flex");
            expect(head.get("align-items")).toBe("center");
            expect(head.get("gap")).toBe("12px");
        });

        it("the ring is 17 px (2 px stroke, 12 % track) centred in its 20 px box, with an accent arc that turns", () => {
            // Board Planner :60: a 24-unit viewBox drawn at 20 px, circle r 9 / stroke 2.5 = a 17.1 px ring with a 2.08 px stroke.
            const ring = declarationsOf(rules, `.${prefix}-progress-ring`);
            expect(ring.get("width")).toBe("17px");
            expect(ring.get("height")).toBe("17px");
            expect(ring.get("margin")).toBe("1.5px");
            expect(ring.get("border")).toBe(`2px solid color-mix(in srgb, ${token("text-1")} 12%, transparent)`);
            expect(ring.get("border-top-color")).toBe(token("accent-ink"));
            expect(ring.get("border-radius")).toBe("50%");
            expect(ring.get("animation")).toBe("spin 1s linear infinite");
        });

        it("the stage line is 12/600, the elapsed line and the label 11 px in the secondary ink", () => {
            const stage = declarationsOf(rules, `.${prefix}-progress-stage`);
            expect(stage.get("font-size")).toBe(token("font-sm"));
            expect(stage.get("font-weight")).toBe("600");
            expect(declarationsOf(rules, `.${prefix}-progress-text`).get("flex")).toBe("1 1 auto");
            const small = declarationsOf(rules, `.${prefix}-progress-elapsed, .${prefix}-progress-label`);
            expect(small.get("font-size")).toBe(token("font-xs"));
            expect(small.get("line-height")).toBe("14px");
            expect(small.get("color")).toBe(token("text-2"));
        });

        it("the action row puts its button at the right; the rationale is a read-only well in regular type", () => {
            const actions = declarationsOf(rules, `.${prefix}-actions-end`);
            expect(actions.get("display")).toBe("flex");
            expect(actions.get("justify-content")).toBe("flex-end");
            const box = declarationsOf(rules, `.${prefix}-markdown-box`);
            expect(box.get("background")).toBe(token("well"));
            expect(box.get("box-shadow")).toBe(`inset 0 0 0 1px ${token("line-strong")}`);
            expect(box.get("border-radius")).toBe("7px");
            expect(box.get("padding")).toBe("8px 10px");
            expect(box.get("font-size")).toBe(token("font-sm"));
            expect(box.get("line-height")).toBe("18px");
            expect(box.get("color")).toBe(token("text-1"));
        });
    });
}
