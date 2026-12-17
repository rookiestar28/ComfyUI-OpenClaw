import { describe, expect, it } from "vitest";

import { parseCssRules, readRepoFile } from "./support/sidebar_css_scan.js";

// Board 03 title bar: one line of at least 48 px holding, in order, the status dot, "OpenClaw" 14/600, the version
// 11 px, the mode chip, then (pushed to the right) the repository link and the Alerts toggle. The header's badges
// wrapper keeps its class and DOM place but takes no box of its own (display: contents), so its children are items of
// the header line and the stylesheet orders them; the late-created mode chip needs no DOM move.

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
    describe(`title bar rules (${name} sheet)`, () => {
        const token = (suffix) => `var(--${prefix}-${suffix})`;

        it("the header is one line of at least 48 px with an 8 px gap", () => {
            const header = declarationsOf(rules, `.${prefix}-header`);
            expect(header.get("display")).toBe("flex");
            expect(header.get("align-items")).toBe("center");
            expect(header.get("box-sizing")).toBe("border-box");
            expect(header.get("min-height")).toBe("48px");
            expect(header.get("gap")).toBe("8px");
            expect(header.get("justify-content")).toBe("flex-start");
        });

        it("the title is 14/600 and does not stretch; the version is 11 px", () => {
            const title = declarationsOf(rules, `.${prefix}-title`);
            expect(title.get("font-size")).toBe(token("font-lg"));
            expect(title.get("font-weight")).toBe("600");
            expect(title.get("line-height")).toBe("20px");
            expect(title.get("flex")).toBe("0 0 auto");
            const version = declarationsOf(rules, `.${prefix}-version`);
            expect(version.get("font-size")).toBe(token("font-xs"));
            expect(version.get("line-height")).toBe("14px");
            // Board Shell :41 and :107 draw the version in #c3c6cf (text-2). Over a translucent (glass) title bar's worst case,
            // the fill over black or white, the muted tertiary ink is 3.05:1 (dark) and 4.20:1 (light), under the 4.5:1 text
            // minimum; the secondary ink keeps the label above it on the solid and on the glass bar alike.
            expect(version.get("color")).toBe(token("text-2"));
        });

        it("the repository link reads in the link ink of the board, not the plain text colour", () => {
            expect(declarationsOf(rules, `.${prefix}-repo-link`).get("color")).toBe(token("accent-ink-raised"));
        });

        it("the badges wrapper takes no box, so its children line up in the header", () => {
            expect(declarationsOf(rules, `.${prefix}-badges`).get("display")).toBe("contents");
        });

        it("the elements are ordered dot, title, version, mode chip, then link and Alerts at the right", () => {
            expect(declarationsOf(rules, `.${prefix}-status-dot`).get("order")).toBe("0");
            expect(declarationsOf(rules, `.${prefix}-title`).get("order")).toBe("1");
            expect(declarationsOf(rules, `.${prefix}-version`).get("order")).toBe("2");
            expect(declarationsOf(rules, `.${prefix}-mode-badge`).get("order")).toBe("3");
            const link = declarationsOf(rules, `.${prefix}-repo-link`);
            expect(link.get("order")).toBe("4");
            expect(link.get("margin-left")).toBe("auto");
            // The Alerts toggle has no legacy twin (core-only class), so only the core sheet orders it.
            if (prefix === "openclaw") expect(declarationsOf(rules, `.${prefix}-notification-toggle`).get("order")).toBe("5");
        });
    });
}
