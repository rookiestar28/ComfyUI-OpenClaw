/** Render recent logs and bounded deep-link highlighting. */
import { setCanonicalClassWithLegacyTwin } from "../openclaw_utils.js";
import { createCollapsibleSection } from "./settings_tab_dom.js";
import { setDisclosureState } from "../openclaw_icons.js";

// Auto-expand a targeted disclosure through the same state function the click uses, so the content, the chevron and
// aria-expanded cannot disagree after a deep link.
function expandDisclosure(target) {
    if (!target) return;
    const content = target.querySelector(".openclaw-collapsible-content");
    const header = target.querySelector(".openclaw-collapsible-header");
    const toggle = header ? header.querySelector('[data-disclosure="chevron"]') : null;
    if (content) content.style.display = "block";
    if (header && toggle) setDisclosureState(header, toggle, true);
}

export function renderSettingsLogs({ scroll, logRes, schedule }) {
    // -- Logs Section: a disclosure, collapsed by default (board 05), with no help button and no description --
    const { container: logsSection, content: logsContent } = createCollapsibleSection("Recent Logs", "", false, { help: false });
    const logView = document.createElement("div");
    logView.className = "openclaw-log-viewer openclaw-log-viewer moltbot-log-viewer";

    if (logRes.ok) {
        const content = logRes.data?.content;
        logView.textContent = Array.isArray(content) ? content.join("\n") : String(content ?? "");
    } else {
        const detail = [
            logRes.status ? `HTTP ${logRes.status}` : null,
            logRes.error || "request_failed",
        ].filter(Boolean).join(" — ");
        logView.textContent = `Failed to load logs: ${detail}`;
    }

    logsContent.appendChild(logView);
    scroll.appendChild(logsSection);

    // F48: Deep Link Handling
    // Format: #settings/sectionId
    // We need to map known sections or just rely on text content matching if we didn't add IDs?
    // Let's rely on checking hash after render.
    schedule(() => {
        const hash = window.location.hash;
        if (hash && hash.startsWith("#settings/")) {
            const sectionKey = hash.split("/")[1];
            let target = null;

            // Simple mapping based on section titles we created
            // "LLM Settings" -> "llm"
            // "UI Key Store" -> "secrets"
            // "Recent Logs" -> "logs"
            // "System Health" -> "health"

            const sections = Array.from(scroll.querySelectorAll(".openclaw-section"));
            if (sectionKey === "llm") target = sections.find(s => s.textContent.includes("LLM Settings"));
            else if (sectionKey === "secrets") {
                target = sections.find(s => s.textContent.includes("UI Key Store"));
                expandDisclosure(target);
            }
            else if (sectionKey === "logs") {
                target = sections.find(s => s.textContent.includes("Recent Logs"));
                expandDisclosure(target);
            }
            else if (sectionKey === "health") target = sections.find(s => s.textContent.includes("System Health"));

            if (target) {
                target.scrollIntoView({ behavior: "smooth", block: "start" });
                // The flash is a class (the stylesheet owns the colour); the bounded timer removes it again.
                setCanonicalClassWithLegacyTwin(target, "openclaw-section-flash", true);
                schedule(() => setCanonicalClassWithLegacyTwin(target, "openclaw-section-flash", false), 2000);
            }
        }
    }, 100);
}
