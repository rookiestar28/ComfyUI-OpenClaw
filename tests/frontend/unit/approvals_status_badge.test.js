import { describe, expect, it } from "vitest";

import { renderApprovalBadge } from "../../../web/tabs/approvals_badge.js";

// The status badge of an approval row. The word and the tone class come from fixed maps keyed by the four statuses
// the backend defines; any other value is shown as inert escaped text with no modifier class, so the raw value never
// reaches the class attribute and never becomes markup.

function badgeOf(status) {
    const host = document.createElement("div");
    host.innerHTML = `<div class="row">${renderApprovalBadge(status)}</div>`;
    return host;
}

const KNOWN = [
    ["pending", "Pending"],
    ["approved", "Approved"],
    ["rejected", "Rejected"],
    ["expired", "Expired"],
];

describe("approval status badge: known statuses", () => {
    for (const [status, word] of KNOWN) {
        it(`${status} shows the word ${word} with the base class and exactly one modifier`, () => {
            const host = badgeOf(status);
            const badges = host.querySelectorAll(".openclaw-badge");
            expect(badges.length).toBe(1);
            expect(badges[0].textContent).toBe(word);
            expect([...badges[0].classList]).toEqual(["openclaw-badge", status]);
            expect(badges[0].attributes.length).toBe(1);
        });
    }
});

describe("approval status badge: unknown statuses", () => {
    const HOSTILE = [
        `"><img src=x onerror=alert(1)>`,
        `pending" onmouseover="alert(1)`,
        `<script>alert(1)</script>`,
        `approved</span><b id="x">`,
        `a b c`,
    ];

    for (const status of HOSTILE) {
        it(`shows ${JSON.stringify(status)} as inert text with the bare badge class`, () => {
            const host = badgeOf(status);
            expect(host.querySelectorAll("img, script, b, [onerror], [onmouseover]").length).toBe(0);
            const row = host.querySelector(".row");
            expect(row.children.length).toBe(1);
            const badge = row.children[0];
            expect(badge.tagName).toBe("SPAN");
            expect([...badge.classList]).toEqual(["openclaw-badge"]);
            expect(badge.attributes.length).toBe(1);
            expect(badge.textContent).toBe(status);
        });
    }

    it("treats names that exist on plain objects as unknown, not as map entries", () => {
        for (const status of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"]) {
            const badge = badgeOf(status).querySelector(".openclaw-badge");
            expect([...badge.classList]).toEqual(["openclaw-badge"]);
            expect(badge.textContent).toBe(status);
        }
    });

    it("is case sensitive: the backend's lower-case values are the only known ones", () => {
        const badge = badgeOf("PENDING").querySelector(".openclaw-badge");
        expect([...badge.classList]).toEqual(["openclaw-badge"]);
        expect(badge.textContent).toBe("PENDING");
    });

    it("does not throw for a missing or non-string status and shows no text for it", () => {
        for (const status of [undefined, null, 0, 42, {}, []]) {
            const badge = badgeOf(status).querySelector(".openclaw-badge");
            expect([...badge.classList]).toEqual(["openclaw-badge"]);
            expect(badge.textContent).toBe("");
        }
    });
});
