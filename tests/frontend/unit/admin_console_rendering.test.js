import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mountAdminConsole } from "../../../web/admin_console_app.js";

const ROOT = path.resolve(import.meta.dirname, "../../..");

// IMPORTANT: mount the real shipped shell instead of a hand-written fixture so a
// renamed element ID or a dropped panel fails here instead of silently skipping
// the render-safety assertions.
function loadAdminConsoleShell() {
    const html = fs.readFileSync(path.join(ROOT, "web/admin_console.html"), "utf8");
    const shell = html.match(/<div class="shell">[\s\S]*?<\/div>\s*<script/);
    if (!shell) {
        throw new Error("admin_console.html no longer exposes a .shell container");
    }
    return shell[0].replace(/<script$/, "");
}

const HOSTILE_IMG = '<img src=x onerror="globalThis.__openclawXss=1">';
const HOSTILE_SCRIPT = '"><script>globalThis.__openclawXss=1</script>';
const HOSTILE_ATTR = "' onmouseover='globalThis.__openclawXss=1";

const HOSTILE_RUN = {
    run_id: `run-${HOSTILE_IMG}`,
    status: `failed${HOSTILE_SCRIPT}`,
    schedule_id: `sched-${HOSTILE_ATTR}`,
    template_id: `tmpl-${HOSTILE_IMG}`,
    started_at: `2026-09-06${HOSTILE_SCRIPT}`,
};

const HOSTILE_APPROVAL = {
    approval_id: `apr-${HOSTILE_IMG}`,
    template_id: `tmpl-${HOSTILE_SCRIPT}`,
    source: `chat-${HOSTILE_ATTR}`,
};

const HOSTILE_SCHEDULE = {
    schedule_id: `sch-${HOSTILE_ATTR}`,
    name: `nightly-${HOSTILE_IMG}`,
    enabled: true,
    trigger_type: `cron${HOSTILE_SCRIPT}`,
    template_id: `tmpl-${HOSTILE_IMG}`,
};

const HOSTILE_ERROR = `backend_failure ${HOSTILE_IMG}`;

function jsonResponse(payload, status = 200) {
    return new Response(JSON.stringify(payload), {
        status,
        headers: { "Content-Type": "application/json" },
    });
}

function createFetchRouter(overrides = {}) {
    const calls = [];
    const impl = vi.fn(async (url, options = {}) => {
        calls.push({ url: String(url), method: options.method || "GET", body: options.body });
        const target = String(url);
        for (const [suffix, handler] of Object.entries(overrides)) {
            if (target.includes(suffix)) {
                return handler(target, options);
            }
        }
        if (target.includes("/health")) {
            return jsonResponse({
                ok: true,
                pack: { name: "ComfyUI-OpenClaw", version: "test" },
                config: { provider: "openai", llm_key_configured: false },
                stats: { approvals_pending: 0, queue_depth: 0, observability: { total_dropped: 0 } },
                control_plane: { mode: "test" },
                deployment_profile: "unit",
                uptime_sec: 1,
            });
        }
        if (target.includes("/logs/tail")) {
            return jsonResponse({ ok: true, content: [] });
        }
        if (target.includes("/runs")) {
            return jsonResponse({ ok: true, runs: [HOSTILE_RUN] });
        }
        if (target.includes("/approvals")) {
            return jsonResponse({ ok: true, approvals: [HOSTILE_APPROVAL] });
        }
        if (target.includes("/schedules")) {
            return jsonResponse({ ok: true, schedules: [HOSTILE_SCHEDULE] });
        }
        if (target.includes("/config")) {
            return jsonResponse({ ok: true, config: { provider: "openai" } });
        }
        return jsonResponse({ ok: true });
    });
    return { impl, calls };
}

async function settle() {
    for (let i = 0; i < 12; i += 1) {
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
}

async function mountWith(router) {
    vi.stubGlobal("fetch", router.impl);
    const console_ = mountAdminConsole(document);
    await settle();
    return console_;
}

function assertNoLiveMarkup(container, label) {
    expect(container.querySelectorAll("img"), `${label}: injected img`).toHaveLength(0);
    expect(container.querySelectorAll("script"), `${label}: injected script`).toHaveLength(0);
    for (const element of container.querySelectorAll("*")) {
        for (const attribute of element.getAttributeNames()) {
            expect(attribute.toLowerCase().startsWith("on"), `${label}: ${attribute}`).toBe(false);
        }
    }
}

describe("S104 admin console render safety", () => {
    beforeEach(() => {
        localStorage.clear();
        delete globalThis.__openclawXss;
        document.body.innerHTML = loadAdminConsoleShell();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        document.body.replaceChildren();
        delete globalThis.__openclawXss;
    });

    it("renders hostile run fields as literal text", async () => {
        await mountWith(createFetchRouter());

        const runsList = document.getElementById("runsList");
        assertNoLiveMarkup(runsList, "runs");
        expect(runsList.textContent).toContain(HOSTILE_RUN.run_id);
        expect(runsList.textContent).toContain(HOSTILE_RUN.template_id);
        expect(runsList.textContent).toContain(HOSTILE_RUN.schedule_id);
        expect(globalThis.__openclawXss).toBeUndefined();
    });

    it("renders hostile approval fields as literal text", async () => {
        await mountWith(createFetchRouter());

        const approvalsList = document.getElementById("approvalsList");
        assertNoLiveMarkup(approvalsList, "approvals");
        expect(approvalsList.textContent).toContain(HOSTILE_APPROVAL.approval_id);
        expect(approvalsList.textContent).toContain(HOSTILE_APPROVAL.template_id);
        expect(approvalsList.textContent).toContain(HOSTILE_APPROVAL.source);
    });

    it("renders hostile schedule fields as literal text", async () => {
        await mountWith(createFetchRouter());

        const schedulesList = document.getElementById("schedulesList");
        assertNoLiveMarkup(schedulesList, "schedules");
        expect(schedulesList.textContent).toContain(HOSTILE_SCHEDULE.name);
        expect(schedulesList.textContent).toContain(HOSTILE_SCHEDULE.schedule_id);
        expect(schedulesList.textContent).toContain(HOSTILE_SCHEDULE.trigger_type);
    });

    it("renders hostile approval and schedule fetch errors as literal text", async () => {
        await mountWith(
            createFetchRouter({
                "/approvals": () => jsonResponse({ ok: false, error: HOSTILE_ERROR }, 500),
                "/schedules": () => jsonResponse({ ok: false, error: HOSTILE_ERROR }, 500),
            }),
        );

        const approvalsList = document.getElementById("approvalsList");
        const schedulesList = document.getElementById("schedulesList");
        assertNoLiveMarkup(approvalsList, "approvals error");
        assertNoLiveMarkup(schedulesList, "schedules error");
        expect(approvalsList.textContent).toContain(HOSTILE_ERROR);
        expect(schedulesList.textContent).toContain(HOSTILE_ERROR);
    });

    it("keeps empty-state text for runs, approvals and schedules", async () => {
        await mountWith(
            createFetchRouter({
                "/runs": () => jsonResponse({ ok: true, runs: [] }),
                "/approvals": () => jsonResponse({ ok: true, approvals: [] }),
                "/schedules": () => jsonResponse({ ok: true, schedules: [] }),
            }),
        );

        expect(document.getElementById("runsList").textContent).toContain("No run records.");
        expect(document.getElementById("approvalsList").textContent).toContain("No pending approvals.");
        expect(document.getElementById("schedulesList").textContent).toContain("No schedules configured.");
        expect(document.querySelectorAll("#runsList .tiny").length).toBeGreaterThan(0);
    });

    it("keeps approval and schedule actions wired to the exact backend routes", async () => {
        const router = createFetchRouter();
        await mountWith(router);

        const approveButton = document.querySelector("#approvalsList button");
        expect(approveButton?.textContent).toBe("Approve");
        approveButton.click();
        await settle();

        const approveCall = router.calls.find(
            (call) => call.method === "POST" && call.url.includes("/approve"),
        );
        expect(approveCall, "approve request").toBeTruthy();
        expect(approveCall.url).toContain(encodeURIComponent(HOSTILE_APPROVAL.approval_id));

        const toggleButton = document.querySelector("#schedulesList button");
        expect(toggleButton?.textContent).toBe("Toggle");
        toggleButton.click();
        await settle();

        const toggleCall = router.calls.find(
            (call) => call.method === "POST" && call.url.includes("/toggle"),
        );
        expect(toggleCall, "toggle request").toBeTruthy();
        expect(toggleCall.url).toContain(encodeURIComponent(HOSTILE_SCHEDULE.schedule_id));
    });
});

// The logs-tail API answers { ok, content: [line, ...], filtered } and has never answered a
// `tail` string. These tests feed the real response shape, so a box that reads another
// field shows the empty text here instead of silently hiding every error line.
// The box has three states. A failed request or an answer in the wrong shape is the
// "unavailable" state, never the empty text, which is reserved for a log without error lines.
const EMPTY_ERRORS_TEXT = "No recent error lines.";
const UNAVAILABLE_TITLE = "Recent error lines unavailable.";
const FORMAT_REASON = "The log response was not in the expected format.";

function logsRouter(payload, status = 200) {
    return createFetchRouter({ "/logs/tail": () => jsonResponse(payload, status) });
}

function errorsBoxNode() {
    return document.getElementById("errorsBox");
}

function errorsBoxText() {
    return errorsBoxNode().textContent;
}

// Every state sets the class from scratch: "box" plus exactly one state class.
function stateClasses(box) {
    return Array.from(box.classList)
        .filter((name) => name !== "box")
        .sort();
}

function expectEmptyState() {
    const box = errorsBoxNode();
    expect(box.classList.contains("box")).toBe(true);
    expect(stateClasses(box)).toEqual(["is-empty"]);
    expect(box.childNodes).toHaveLength(1);
    expect(box.textContent).toBe(EMPTY_ERRORS_TEXT);
}

function expectErrorState(lines) {
    const box = errorsBoxNode();
    expect(box.classList.contains("box")).toBe(true);
    expect(stateClasses(box)).toEqual(["is-error"]);
    expect(box.childNodes).toHaveLength(1);
    expect(box.textContent).toBe(lines.join("\n"));
}

function expectUnavailableState(reason) {
    const box = errorsBoxNode();
    expect(box.classList.contains("box")).toBe(true);
    expect(stateClasses(box)).toEqual(["is-unavailable"]);
    expect(box.childNodes).toHaveLength(2);
    const [title, detail] = Array.from(box.children);
    expect(title.tagName).toBe("DIV");
    expect(title.className).toBe("box-title");
    expect(title.textContent).toBe(UNAVAILABLE_TITLE);
    expect(detail.tagName).toBe("DIV");
    expect(detail.className).toBe("box-detail");
    expect(detail.textContent).toBe(reason);
    expect(box.textContent).toBe(`${UNAVAILABLE_TITLE}${reason}`);
}

// A response-like object lets a test return a status that `new Response()` refuses (99, 600)
// or that a real response never has (a string), through the real `api.request` path.
function responseLike(status, { ok = false, statusText = "" } = {}) {
    return { ok, status, statusText, text: async () => "" };
}

describe("R307 admin console recent errors box", () => {
    beforeEach(() => {
        localStorage.clear();
        delete globalThis.__openclawXss;
        document.body.innerHTML = loadAdminConsoleShell();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        document.body.replaceChildren();
        delete globalThis.__openclawXss;
    });

    it("shows only the error lines of the content list, in order", async () => {
        await mountWith(
            logsRouter({
                ok: true,
                content: [
                    "INFO boot complete",
                    "ERROR database unreachable",
                    "DEBUG cache warm",
                    "Traceback (most recent call last):",
                    "WARNING slow response",
                ],
                filtered: false,
            }),
        );

        expect(errorsBoxText()).toBe("ERROR database unreachable\nTraceback (most recent call last):");
    });

    it("keeps the keyword filter: whole words, any case", async () => {
        await mountWith(
            logsRouter({
                ok: true,
                content: [
                    "error: a",
                    "Traceback b",
                    "FATAL c",
                    "critical d",
                    "errors e",
                    "terror f",
                    "fatality g",
                    "info h",
                ],
            }),
        );

        expect(errorsBoxText().split("\n")).toEqual(["error: a", "Traceback b", "FATAL c", "critical d"]);
    });

    it("keeps the 40-line cap: the last 40 matching lines, in their original order", async () => {
        const content = [];
        for (let i = 1; i <= 60; i += 1) {
            content.push(`INFO noise ${i}`, `ERROR failure ${i}`);
        }
        await mountWith(logsRouter({ ok: true, content }));

        const shown = errorsBoxText().split("\n");
        expect(shown).toHaveLength(40);
        expect(shown[0]).toBe("ERROR failure 21");
        expect(shown[39]).toBe("ERROR failure 60");
        expect(shown).toEqual(Array.from({ length: 40 }, (_, index) => `ERROR failure ${index + 21}`));
    });

    // Re-pinned: a readable list without error lines keeps the empty text (and now carries the
    // empty state class); an answer without a content list moves to the unavailable state below.
    it.each([
        ["an empty list", { ok: true, content: [] }],
        ["only non-string entries", { ok: true, content: [null, 7, { message: "error in an object" }] }],
        ["only lines without a keyword", { ok: true, content: ["INFO a", "WARNING b"] }],
    ])("keeps the empty text for %s", async (_label, payload) => {
        await mountWith(logsRouter(payload));

        expect(errorsBoxText()).toBe(EMPTY_ERRORS_TEXT);
        expectEmptyState();
    });

    it.each([
        ["no content field", { ok: true }, null],
        ["a string content", { ok: true, content: "error: not a list" }, "error: not a list"],
        ["an object content", { ok: true, content: { line: "error: not a list" } }, "error: not a list"],
    ])("shows the unavailable state for %s", async (_label, payload, hidden) => {
        await mountWith(logsRouter(payload));

        expectUnavailableState(FORMAT_REASON);
        if (hidden) {
            expect(errorsBoxText()).not.toContain(hidden);
        }
    });

    it("skips non-string entries and still shows the error lines around them", async () => {
        await mountWith(logsRouter({ ok: true, content: [null, "ERROR kept", 7, { message: "error" }, "fatal kept"] }));

        expect(errorsBoxText()).toBe("ERROR kept\nfatal kept");
    });

    // Re-pinned: every failed request is the unavailable state with an exact reason from the HTTP
    // status only; the text the failure carried (an error code, a body line, an exception) stays hidden.
    it.each([
        [
            "HTTP 500 with the failure body",
            () => jsonResponse({ ok: false, error: "logs_tail_failed" }, 500),
            "The log request failed: HTTP 500.",
            "logs_tail_failed",
        ],
        [
            "HTTP 403",
            () => jsonResponse({ ok: false, error: "forbidden" }, 403),
            "The log request failed: HTTP 403.",
            "forbidden",
        ],
        [
            "a failed answer that still carries content",
            () => jsonResponse({ ok: false, content: ["ERROR must not show"] }, 500),
            "The log request failed: HTTP 500.",
            "ERROR must not show",
        ],
        [
            "a rejected request",
            () => {
                throw new TypeError("network down");
            },
            "The log request failed: no response.",
            "network down",
        ],
    ])("shows the unavailable state and keeps the rest of the dashboard for %s", async (_label, handler, reason, hidden) => {
        await mountWith(createFetchRouter({ "/logs/tail": handler }));

        expectUnavailableState(reason);
        expect(errorsBoxText()).not.toContain(hidden);
        expect(errorsBoxText()).not.toBe(EMPTY_ERRORS_TEXT);
        expect(document.getElementById("globalStatus").textContent).toContain("Dashboard refreshed at");
        expect(document.getElementById("dashKv").children.length).toBeGreaterThan(0);
    });

    it("renders hostile log lines as literal text", async () => {
        const hostileImage = `${HOSTILE_IMG} error`;
        const hostileScript = `${HOSTILE_SCRIPT} fatal`;
        await mountWith(logsRouter({ ok: true, content: [hostileImage, hostileScript] }));

        const errorsBox = document.getElementById("errorsBox");
        assertNoLiveMarkup(errorsBox, "errors box");
        expect(errorsBox.textContent).toBe(`${hostileImage}\n${hostileScript}`);
        expect(globalThis.__openclawXss).toBeUndefined();
    });

    // Re-pinned: the retired `tail` field is still never read; an answer that only has it is an
    // answer without a content list, so the box says the log is unavailable.
    it("does not read the retired tail string", async () => {
        await mountWith(logsRouter({ ok: true, tail: "ERROR from a field the API never returned" }));

        expectUnavailableState(FORMAT_REASON);
        expect(errorsBoxText()).not.toContain("ERROR from a field the API never returned");
    });
});

describe("R312 admin console recent errors box states", () => {
    beforeEach(() => {
        localStorage.clear();
        delete globalThis.__openclawXss;
        document.body.innerHTML = loadAdminConsoleShell();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        document.body.replaceChildren();
        delete globalThis.__openclawXss;
    });

    it("starts without a state class until the first answer", () => {
        expect(stateClasses(errorsBoxNode())).toEqual([]);
    });

    it("marks the error lines as the error state and a clean log as the empty state", async () => {
        await mountWith(logsRouter({ ok: true, content: ["INFO a", "ERROR b", "fatal c"] }));
        expectErrorState(["ERROR b", "fatal c"]);

        document.body.innerHTML = loadAdminConsoleShell();
        await mountWith(logsRouter({ ok: true, content: ["INFO a"] }));
        expectEmptyState();
    });

    // The reason line is built from the HTTP status alone: an integer from 100 to 599.
    it.each([
        ["HTTP 100", 100, "The log request failed: HTTP 100."],
        ["HTTP 401", 401, "The log request failed: HTTP 401."],
        ["HTTP 599", 599, "The log request failed: HTTP 599."],
        ["status 0", 0, "The log request failed: no response."],
        ["a missing status", undefined, "The log request failed: no response."],
        ["a null status", null, "The log request failed: no response."],
        ["a string status", "500", "The log request failed: no response."],
        ["status 99", 99, "The log request failed: no response."],
        ["status 600", 600, "The log request failed: no response."],
        ["a fractional status", 500.5, "The log request failed: no response."],
        ["a negative status", -1, "The log request failed: no response."],
    ])("builds the reason from the status alone for %s", async (_label, status, reason) => {
        const router = createFetchRouter({
            "/logs/tail": () => responseLike(status, { statusText: `${HOSTILE_IMG} status text` }),
        });
        await mountWith(router);

        expectUnavailableState(reason);
        assertNoLiveMarkup(errorsBoxNode(), "errors box");
        expect(errorsBoxText()).not.toContain("status text");
        expect(globalThis.__openclawXss).toBeUndefined();
    });

    it("reports HTTP 404 when neither route prefix has the logs endpoint", async () => {
        await mountWith(createFetchRouter({ "/logs/tail": () => jsonResponse({ ok: false, error: "not_found" }, 404) }));

        expectUnavailableState("The log request failed: HTTP 404.");
        expect(errorsBoxText()).not.toContain("not_found");
    });

    it("treats an ok answer with a non-list content as the format problem, whatever the status", async () => {
        const router = createFetchRouter({
            "/logs/tail": () => ({
                ok: true,
                status: 200,
                statusText: "OK",
                text: async () => JSON.stringify({ ok: true, content: 5 }),
            }),
        });
        await mountWith(router);

        expectUnavailableState(FORMAT_REASON);
    });

    it("never shows the error field, the body or the exception of a failed request", async () => {
        await mountWith(
            createFetchRouter({
                "/logs/tail": () =>
                    jsonResponse({ ok: false, error: HOSTILE_ERROR, message: `${HOSTILE_SCRIPT} body text` }, 500),
            }),
        );

        expectUnavailableState("The log request failed: HTTP 500.");
        assertNoLiveMarkup(errorsBoxNode(), "errors box");
        expect(errorsBoxText()).not.toContain("backend_failure");
        expect(errorsBoxText()).not.toContain("body text");
        expect(globalThis.__openclawXss).toBeUndefined();

        document.body.innerHTML = loadAdminConsoleShell();
        await mountWith(
            createFetchRouter({
                "/logs/tail": () => {
                    throw new TypeError(`${HOSTILE_IMG} client exception`);
                },
            }),
        );

        expectUnavailableState("The log request failed: no response.");
        assertNoLiveMarkup(errorsBoxNode(), "errors box");
        expect(errorsBoxText()).not.toContain("client exception");
        expect(globalThis.__openclawXss).toBeUndefined();
    });

    it("leaves no state class or child element behind when the box changes state", async () => {
        const answers = [
            () => jsonResponse({ ok: false, error: "logs_tail_failed" }, 500),
            () => jsonResponse({ ok: true, content: ["INFO a", "ERROR kept"] }),
            () => jsonResponse({ ok: true, content: ["INFO only"] }),
            () => jsonResponse({ ok: true, tail: "retired" }),
            () => jsonResponse({ ok: true, content: ["fatal again"] }),
        ];
        let served = 0;
        const router = createFetchRouter({
            "/logs/tail": () => {
                const answer = answers[Math.min(served, answers.length - 1)];
                served += 1;
                return answer();
            },
        });
        const adminConsole = await mountWith(router);
        expectUnavailableState("The log request failed: HTTP 500.");

        await adminConsole.refreshAll();
        await settle();
        expectErrorState(["ERROR kept"]);
        expect(errorsBoxNode().children).toHaveLength(0);

        await adminConsole.refreshAll();
        await settle();
        expectEmptyState();

        await adminConsole.refreshAll();
        await settle();
        expectUnavailableState(FORMAT_REASON);

        await adminConsole.refreshAll();
        await settle();
        expectErrorState(["fatal again"]);
        expect(served).toBe(5);
    });
});
