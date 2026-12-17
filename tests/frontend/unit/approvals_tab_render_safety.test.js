import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { apiMock } = vi.hoisted(() => ({
    apiMock: {
        getApprovals: vi.fn(),
        getApproval: vi.fn(),
        approveRequest: vi.fn(),
        rejectRequest: vi.fn(),
    },
}));

// Only the API client is replaced: the real utils module stays in place so the class normalisation pass that runs on
// the rendered list is part of what these tests exercise.
vi.mock("../../../web/openclaw_api.js", () => ({ openclawApi: apiMock }));

const { ApprovalsTab } = await import("../../../web/tabs/approvals_tab.js");

// The approval id travels from the stored request into the `data-id` attribute of the Details, Reject and Approve
// buttons, and the click handler reads it back with `dataset.id`. The list is an HTML string assigned with
// `innerHTML`, so an id that carries markup must stay inert text and must come back byte for byte.

const HOSTILE_IDS = [
    'apr_"><img src=x onerror="globalThis.__openclawXss=1">',
    "apr_' onmouseover='globalThis.__openclawXss=1",
    "apr_&amp;<b>bold</b>",
    'apr_" data-action="approve" data-extra="1',
];

const ACTION_ORDER = ["details", "reject", "approve"];

function pendingRequest(approvalId) {
    return {
        approval_id: approvalId,
        template_id: "portrait_sdxl",
        status: "pending",
        inputs: { prompt: "p" },
        requested_at: "2026-12-14T15:02:00Z",
        source: "discord",
    };
}

async function renderApprovals(approvalId) {
    apiMock.getApprovals.mockResolvedValue({ ok: true, data: { approvals: [pendingRequest(approvalId)] } });
    const container = document.createElement("div");
    document.body.appendChild(container);
    ApprovalsTab.render(container);
    await vi.waitFor(() => expect(container.querySelector("#apr-list .openclaw-list-item")).not.toBeNull());
    return container;
}

function actionButtons(container) {
    return Array.from(container.querySelectorAll("#apr-list button[data-action]"));
}

beforeEach(() => {
    document.body.replaceChildren();
    delete globalThis.__openclawXss;
    Object.values(apiMock).forEach((fn) => fn.mockReset());
    apiMock.approveRequest.mockResolvedValue({ ok: true, data: { executed: false } });
    apiMock.rejectRequest.mockResolvedValue({ ok: true, data: {} });
    vi.stubGlobal("confirm", vi.fn(() => true));
    vi.stubGlobal("alert", vi.fn());
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("approvals list: a hostile approval id stays inert", () => {
    for (const hostileId of HOSTILE_IDS) {
        describe(JSON.stringify(hostileId), () => {
            it("adds no element and runs no handler", async () => {
                const container = await renderApprovals(hostileId);
                const list = container.querySelector("#apr-list");

                expect(list.querySelectorAll("img, b, script, [onerror], [onmouseover], [data-extra]")).toHaveLength(0);
                expect(globalThis.__openclawXss).toBeUndefined();
                expect(list.querySelectorAll(".openclaw-approval-item")).toHaveLength(1);
                expect(list.querySelector(".openclaw-approval-id").textContent).toBe(hostileId);
            });

            it("gives each of the three buttons exactly its own attributes and the exact id", async () => {
                const container = await renderApprovals(hostileId);
                const buttons = actionButtons(container);

                expect(buttons.map((button) => button.dataset.action)).toEqual(ACTION_ORDER);
                for (const button of buttons) {
                    expect(button.getAttributeNames().sort()).toEqual(["class", "data-action", "data-id"]);
                    expect(button.dataset.id).toBe(hostileId);
                }
            });

            it("hands the exact id to approve, reject and details", async () => {
                const container = await renderApprovals(hostileId);
                // A successful approve or reject reloads the list, which shows a loading line until the next
                // response arrives; wait for the button to be back before each click.
                const clickAction = async (action) => {
                    const selector = `#apr-list button[data-action="${action}"]`;
                    await vi.waitFor(() => expect(container.querySelector(selector)).not.toBeNull());
                    container.querySelector(selector).click();
                };

                await clickAction("approve");
                await vi.waitFor(() => expect(apiMock.approveRequest).toHaveBeenCalledTimes(1));
                expect(apiMock.approveRequest.mock.calls[0][0]).toBe(hostileId);

                await clickAction("reject");
                await vi.waitFor(() => expect(apiMock.rejectRequest).toHaveBeenCalledTimes(1));
                expect(apiMock.rejectRequest.mock.calls[0][0]).toBe(hostileId);

                // Details finds the request by its exact id in the loaded list, so the fallback lookup never runs.
                await clickAction("details");
                await vi.waitFor(() => expect(container.querySelector("#apr-modal-content").textContent).not.toBe(""));
                expect(JSON.parse(container.querySelector("#apr-modal-content").textContent).approval_id).toBe(hostileId);
                expect(apiMock.getApproval).not.toHaveBeenCalled();
            });
        });
    }
});

describe("approvals list: ordinary ids are unchanged", () => {
    it("renders a normal id with the same text and attributes", async () => {
        const container = await renderApprovals("apr_0123456789ab");
        const buttons = actionButtons(container);

        expect(container.querySelector(".openclaw-approval-id").textContent).toBe("apr_0123456789ab");
        expect(buttons.map((button) => button.dataset.id)).toEqual(Array(3).fill("apr_0123456789ab"));
        for (const button of buttons) {
            expect(button.getAttributeNames().sort()).toEqual(["class", "data-action", "data-id"]);
        }
    });

    it("renders a numeric id as its text instead of failing", async () => {
        const container = await renderApprovals(42);

        expect(actionButtons(container).map((button) => button.dataset.id)).toEqual(["42", "42", "42"]);
    });
});
