import { describe, expect, it } from "vitest";

import { coreOnlyClasses, markupElements, scanTwinOverrides, unsafeTwinOverrides } from "./support/twin_override_scan.js";

// Sweep for the legacy-twin override trap. Every mounted pane carries both spellings of each class, and the legacy sheet
// is loaded second. A class without a legacy rule (a core-only class) is styled by a core rule alone, so a twinned
// class on the same element whose legacy rule sets the same property with the same specificity silently wins.
// The scanner reads the markup in the scripts and both sheets; see support/twin_override_scan.js for its limits.

const element = (tokens, file = "web/tabs/sample.js") => ({ file, tokens });

describe("legacy twin override scanner", () => {
    const legacyBox = ".moltbot-box { padding: 4px; gap: 2px; }";

    it("reports a core-only rule that a twinned class overrides with the same specificity", () => {
        const hits = unsafeTwinOverrides({
            coreText: ".openclaw-box { padding: 4px; gap: 2px; } .openclaw-only { padding: 16px; gap: 2px; }",
            legacyText: legacyBox,
            elements: [element(["box", "only"])],
        });
        expect(hits.map((hit) => `${hit.property}: ${hit.core.value} vs ${hit.legacy.value}`)).toEqual(["padding: 16px vs 4px"]);
    });

    it("accepts a doubled selector that outranks the twin, and a value the twin also writes", () => {
        expect(
            unsafeTwinOverrides({
                coreText: ".openclaw-box { padding: 4px; } .openclaw-box.openclaw-only { padding: 16px; }",
                legacyText: ".moltbot-box { padding: 4px; }",
                elements: [element(["box", "only"])],
            }),
        ).toEqual([]);
        expect(
            unsafeTwinOverrides({
                coreText: ".openclaw-box { padding: 4px; } .openclaw-only { padding: 4px; }",
                legacyText: ".moltbot-box { padding: 4px; }",
                elements: [element(["box", "only"])],
            }),
        ).toEqual([]);
    });

    it("ignores a legacy rule whose ancestor class never occurs in the same file, and counts it when it does", () => {
        const options = {
            coreText: ".openclaw-box { padding: 4px; } .openclaw-only { padding: 16px; }",
            legacyText: ".moltbot-box { padding: 4px; } .moltbot-form .moltbot-box { padding: 8px; }",
        };
        expect(unsafeTwinOverrides({ ...options, elements: [element(["box", "only"])] }).map((hit) => hit.legacy.selector)).toEqual([".moltbot-box"]);
        const withForm = unsafeTwinOverrides({ ...options, elements: [element(["box", "only"]), element(["form"])] });
        expect(withForm.map((hit) => hit.legacy.selector).sort()).toEqual([".moltbot-box", ".moltbot-form .moltbot-box"]);
    });

    it("does not look at an element that carries no core-only class", () => {
        expect(
            unsafeTwinOverrides({
                coreText: ".openclaw-box { padding: 4px; } .openclaw-only { padding: 16px; }",
                legacyText: legacyBox,
                elements: [element(["box"])],
            }),
        ).toEqual([]);
    });
});

describe("legacy twin overrides in the sidebar markup", () => {
    it("reads the page templates: the PNG Info prompts grid carries a core-only class and a twinned class", () => {
        expect(coreOnlyClasses()).toContain("pnginfo-prompts");
        const prompts = markupElements().find((entry) => entry.file === "web/tabs/png_info_tab.js" && entry.tokens.includes("pnginfo-prompts"));
        expect(prompts?.tokens).toContain("grid-2");
        const pairs = scanTwinOverrides().filter((hit) => hit.element.includes("pnginfo-prompts"));
        expect(pairs.map((hit) => hit.property).sort()).toEqual(["gap", "grid-template-columns"]);
    });

    it("no core-only rule is overridden by the legacy rule of a twinned class on the same element", () => {
        const unsafe = unsafeTwinOverrides().map(
            (hit) => `${hit.file} <${hit.element}> ${hit.property}: ${hit.core.selector} = ${hit.core.value} loses to ${hit.legacy.selector} = ${hit.legacy.value}`,
        );
        expect(unsafe).toEqual([]);
    });
});
