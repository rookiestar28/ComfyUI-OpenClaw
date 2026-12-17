import { escapeHtml } from "../openclaw_text_safety.js";

// Status badge of an approval row.
//
// CRITICAL: the word and the tone class come from the fixed maps below and never from the raw status. The status
// travels through an innerHTML template; interpolating it into the class attribute or the text would let a hostile
// or unexpected value break out of the attribute or inject markup. An unknown status gets no modifier class (the
// bare `.openclaw-badge` rule already draws the neutral face) and is shown as escaped text.
// CRITICAL: look names up with an own-property test. A plain `MAP[status]` would answer for "constructor",
// "toString" or "__proto__" with an inherited function and put it into the markup.

const STATUS_WORDS = Object.freeze({
    pending: "Pending",
    approved: "Approved",
    rejected: "Rejected",
    expired: "Expired",
});

function knownStatus(status) {
    return typeof status === "string" && Object.prototype.hasOwnProperty.call(STATUS_WORDS, status);
}

export function renderApprovalBadge(status) {
    if (knownStatus(status)) {
        return `<span class="openclaw-badge ${status}">${STATUS_WORDS[status]}</span>`;
    }
    const text = typeof status === "string" ? escapeHtml(status) : "";
    return `<span class="openclaw-badge">${text}</span>`;
}
