import { openclawApi } from "../openclaw_api.js";
import {
    showError,
    clearError,
    normalizeLegacyClassNames,
} from "../openclaw_utils.js";
import { escapeHtml } from "../openclaw_text_safety.js";
import { renderApprovalBadge } from "./approvals_badge.js";

function stringifyVal(value) {
    if (typeof value === "object" && value !== null) return "{...}";
    return String(value);
}

function renderInputsSummary(inputs) {
    if (!inputs) return "";
    const keys = Object.keys(inputs);
    if (keys.length === 0) return "No inputs";
    const preview = keys.slice(0, 2).map((key) => `${key}: ${stringifyVal(inputs[key])}`);
    if (keys.length > 2) preview.push(`+${keys.length - 2} more`);
    return escapeHtml(preview.join(", "));
}

function renderApprovalItem(request) {
    const isPending = request.status === "pending";

    // The layout lives in the stylesheet (one surface block per request); no inline styles. Details, Reject and Approve
    // keep this order so the primary action is at the right.
    // CRITICAL: every request field in this template goes through `escapeHtml`, the `data-id` values included. The click
    // handler reads the id back with `dataset.id`, which decodes the entities, so the exact stored id still reaches
    // approve and reject. An id written raw could close the attribute and add markup or handlers to a button that
    // approves or rejects a request; do not "simplify" the three attributes back to plain interpolation.
    const approvalId = escapeHtml(request.approval_id);
    return `
        <div class="openclaw-list-item openclaw-approval-item">
            <div class="openclaw-approval-head">
                <div class="openclaw-approval-info">
                    <div class="openclaw-approval-title">${escapeHtml(request.template_id)}<span class="openclaw-approval-id">${escapeHtml(request.approval_id)}</span></div>
                    <div class="openclaw-approval-line">Inputs: ${renderInputsSummary(request.inputs)}</div>
                    <div class="openclaw-approval-meta">
                        Requested: ${new Date(request.requested_at).toLocaleString()}
                        ${request.source ? `via ${escapeHtml(request.source)}` : ""}
                    </div>
                </div>
                ${renderApprovalBadge(request.status)}
            </div>
            <div class="openclaw-approval-actions">
                <button class="openclaw-btn" data-action="details" data-id="${approvalId}">Details</button>
                ${isPending ? `
                    <button class="openclaw-btn openclaw-btn-danger" data-action="reject" data-id="${approvalId}">Reject</button>
                    <button class="openclaw-btn openclaw-btn-primary" data-action="approve" data-id="${approvalId}">Approve</button>
                ` : ""}
            </div>
        </div>
    `;
}

export const ApprovalsTab = {
    id: "approvals",
    title: "Approvals",
    icon: "pi pi-check-circle",

    render(container) {
        container.innerHTML = `
            <div class="openclaw-panel">
                <div class="openclaw-scroll-area openclaw-approvals-page">
                    <h2 class="openclaw-page-title">Approval Requests</h2>
                    <div class="openclaw-error-box" style="display:none"></div>
                    <div class="openclaw-toolbar openclaw-filter-row" id="apr-toolbar">
                        <div id="apr-filter-btns" class="openclaw-segmented" role="group" aria-label="Filter">
                            <button class="openclaw-segment" data-status="pending" aria-pressed="true">Pending</button>
                            <button class="openclaw-segment" data-status="approved" aria-pressed="false">Approved</button>
                            <button class="openclaw-segment" data-status="rejected" aria-pressed="false">Rejected</button>
                            <button class="openclaw-segment" data-status="" aria-pressed="false">All</button>
                        </div>
                        <button class="openclaw-btn" id="apr-refresh-btn">Refresh</button>
                    </div>
                    <div id="apr-list">
                        <div class="openclaw-empty-state">Loading...</div>
                    </div>
                </div>
            </div>

            <div id="apr-editor-overlay" class="openclaw-modal-overlay" style="display:none;">
                <div id="apr-details-modal" class="openclaw-modal" style="width: 600px;">
                    <div class="openclaw-modal-header">
                        <span id="apr-modal-title">Request Details</span>
                    </div>
                    <div class="openclaw-modal-body">
                        <div style="font-family: var(--openclaw-font-mono); font-size: var(--openclaw-font-xs); background: var(--openclaw-well); padding: 10px; border-radius: 7px; box-shadow: inset 0 0 0 1px var(--openclaw-line-strong); height: 300px; overflow: auto; white-space: pre-wrap;" id="apr-modal-content"></div>
                    </div>
                    <div class="openclaw-modal-footer">
                        <button class="openclaw-btn" id="apr-modal-close">Close</button>
                        <div id="apr-modal-actions" style="display:flex; gap:10px;"></div>
                    </div>
                </div>
            </div>
        `;
        normalizeLegacyClassNames(container);

        const ui = {
            list: container.querySelector("#apr-list"),
            filters: container.querySelector("#apr-filter-btns"),
            refreshBtn: container.querySelector("#apr-refresh-btn"),
            modal: {
                overlay: container.querySelector("#apr-editor-overlay"),
                content: container.querySelector("#apr-modal-content"),
                close: container.querySelector("#apr-modal-close"),
                actions: container.querySelector("#apr-modal-actions"),
            },
        };

        const currentState = {
            status: "pending",
            approvals: [],
        };

        const renderList = () => {
            if (currentState.approvals.length === 0) {
                ui.list.innerHTML = '<div class="openclaw-empty-state">No requests found.</div>';
                return;
            }
            ui.list.innerHTML = `<div class="openclaw-list-card">${currentState.approvals.map(renderApprovalItem).join("")}</div>`;
            normalizeLegacyClassNames(ui.list);
        };

        const loadApprovals = async () => {
            clearError(container);
            ui.list.innerHTML = '<div style="padding: 10px; text-align: center;">Loading...</div>';

            const params = { limit: 100 };
            if (currentState.status) params.status = currentState.status;

            const res = await openclawApi.getApprovals(params);
            if (res.ok) {
                currentState.approvals = res.data.approvals || [];
                renderList();
            } else {
                ui.list.innerHTML = "";
                showError(container, res.error);
            }
        };

        const handleApprove = async (id) => {
            if (!confirm("Approve this request? It will be executed immediately.")) return;

            const res = await openclawApi.approveRequest(id, { autoExecute: true });
            if (res.ok) {
                alert(`Approved! ${res.data.executed ? `Executed as prompt ${res.data.prompt_id}` : "Marked approved."}`);
                loadApprovals();
            } else {
                showError(container, `Approval failed: ${res.error}`);
            }
        };

        const handleReject = async (id) => {
            if (!confirm("Reject this request?")) return;

            const res = await openclawApi.rejectRequest(id);
            if (res.ok) {
                loadApprovals();
            } else {
                showError(container, `Rejection failed: ${res.error}`);
            }
        };

        const closeModal = () => {
            ui.modal.overlay.style.display = "none";
        };

        const openModal = () => {
            ui.modal.overlay.style.display = "flex";
        };

        const showDetails = async (id) => {
            let request = currentState.approvals.find((approval) => approval.approval_id === id);
            if (!request) {
                const res = await openclawApi.getApproval(id);
                if (res.ok) request = res.data.approval;
            }
            if (!request) return;

            ui.modal.content.textContent = JSON.stringify(request, null, 2);
            if (request.status === "pending") {
                ui.modal.actions.innerHTML = `
                    <button class="openclaw-btn openclaw-btn-primary" id="apr-modal-approve">Approve</button>
                    <button class="openclaw-btn openclaw-btn-danger" id="apr-modal-reject">Reject</button>
                `;
                container.querySelector("#apr-modal-approve").onclick = () => {
                    handleApprove(id);
                    closeModal();
                };
                container.querySelector("#apr-modal-reject").onclick = () => {
                    handleReject(id);
                    closeModal();
                };
            } else {
                ui.modal.actions.innerHTML = "";
            }
            openModal();
        };

        ui.filters.addEventListener("click", (event) => {
            const btn = event.target.closest("button[data-status]");
            if (!btn || btn.parentElement !== ui.filters) return;

            // The selected segment is the one with aria-pressed="true"; the stylesheet draws the ring and weight from it.
            ui.filters
                .querySelectorAll("button[data-status]")
                .forEach((button) => button.setAttribute("aria-pressed", button === btn ? "true" : "false"));
            currentState.status = btn.dataset.status;
            loadApprovals();
        });

        ui.refreshBtn.addEventListener("click", loadApprovals);
        ui.list.addEventListener("click", (event) => {
            const btn = event.target.closest("button[data-action]");
            if (!btn) return;
            const action = btn.dataset.action;
            const id = btn.dataset.id;

            if (action === "approve") handleApprove(id);
            else if (action === "reject") handleReject(id);
            else if (action === "details") showDetails(id);
        });

        ui.modal.close.addEventListener("click", closeModal);
        ui.modal.overlay.addEventListener("click", (event) => {
            if (event.target === ui.modal.overlay) closeModal();
        });

        loadApprovals();
    },
};
