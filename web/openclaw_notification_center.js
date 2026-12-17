import { openclawNotifications } from "./openclaw_notifications.js";
import { escapeHtml } from "./openclaw_text_safety.js";

function formatNotificationTime(value) {
    if (!value) return "";
    try {
        return new Date(value).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
        });
    } catch {
        return "";
    }
}

// The popover hangs under the tab track: its top is the track's bottom edge plus the track's own 8 px bottom margin.
const POPOVER_TOP_PROPERTY = "--openclaw-popover-top";
const POPOVER_GAP = 8;

export class OpenClawNotificationCenter {
    constructor({ notifications = openclawNotifications, onAction = null } = {}) {
        this.notifications = notifications;
        this.onAction = onAction;
        this.nodes = null;
        this.notificationsOpen = false;
        this.snapshot = [];
        this.trackObserver = null;
        this.unsubscribe = this.notifications.subscribe((entries) => {
            this.snapshot = Array.isArray(entries) ? entries : [];
            this.render();
        });
    }

    setActionHandler(handler) {
        this.onAction = typeof handler === "function" ? handler : null;
    }

    buildToggle() {
        const button = document.createElement("button");
        button.className = "openclaw-notification-toggle";
        button.id = "openclaw-notification-toggle";
        button.type = "button";
        button.innerHTML = `
            <span class="openclaw-notification-toggle-label">Alerts</span>
            <span class="openclaw-notification-badge" hidden>0</span>
        `;
        button.addEventListener("click", () => this.toggle());

        this.nodes = this.nodes || {};
        this.nodes.toggle = button;
        this.nodes.badge = button.querySelector(".openclaw-notification-badge");
        return button;
    }

    buildPanel() {
        const panel = document.createElement("div");
        panel.className = "openclaw-notification-panel";
        panel.id = "openclaw-notification-panel";
        panel.hidden = true;
        panel.innerHTML = `
            <div class="openclaw-notification-panel-header">
                <div>
                    <div class="openclaw-notification-panel-title">Notification Center</div>
                    <div class="openclaw-notification-panel-subtitle">Persistent operator alerts and actions</div>
                </div>
                <button type="button" class="openclaw-notification-close" aria-label="Close notification center">x</button>
            </div>
            <div class="openclaw-notification-list"></div>
        `;

        panel.querySelector(".openclaw-notification-close").addEventListener("click", () => {
            this.close();
        });

        panel.querySelector(".openclaw-notification-list").addEventListener("click", (event) => {
            const button = event.target.closest("button[data-notification-action]");
            if (!button) return;
            const action = button.getAttribute("data-notification-action");
            const id = button.getAttribute("data-notification-id");
            if (!id) return;

            if (action === "ack") {
                this.notifications.acknowledge(id);
                return;
            }
            if (action === "dismiss") {
                this.notifications.dismiss(id);
                return;
            }
            if (action === "open") {
                const entry = this.snapshot.find((item) => item.id === id);
                if (!entry?.action || !this.onAction) return;
                this.notifications.acknowledge(id);
                this.onAction(entry.action);
            }
        });

        this.nodes = this.nodes || {};
        this.nodes.panel = panel;
        this.nodes.list = panel.querySelector(".openclaw-notification-list");
        return panel;
    }

    toggle() {
        this.notificationsOpen = !this.notificationsOpen;
        this.render();
    }

    close() {
        this.notificationsOpen = false;
        this.render();
    }

    /**
     * The element the popover hangs under: the capsule that holds the title bar, the track and the banner, else the bare
     * track (a host that has no capsule). The capsule is a direct child of the sidebar root, which is the popover's
     * positioned ancestor, so its offsets are measured in the popover's own coordinates.
     */
    _anchorTarget(root) {
        return root?.querySelector(":scope > .openclaw-chrome") || root?.querySelector(".openclaw-tabs") || null;
    }

    /**
     * Put the popover's top under the capsule.
     *
     * IMPORTANT: the capsule's height changes with the adaptive track rows and with the banner, so a fixed top would
     * overlap it at one width and leave a gap at another. Measure the capsule, never the track alone: the track sits
     * inside the capsule, so its offsets are relative to the capsule and would put the popover over the capsule. The
     * value is a custom property on the panel (the stylesheet owns the rest of the placement) and is rewritten only
     * when it changes.
     */
    _anchorPanel() {
        const panel = this.nodes?.panel;
        const anchor = this._anchorTarget(panel?.parentElement);
        if (!anchor) return;
        const top = `${anchor.offsetTop + anchor.offsetHeight + POPOVER_GAP}px`;
        if (panel.style.getPropertyValue(POPOVER_TOP_PROPERTY) !== top) {
            panel.style.setProperty(POPOVER_TOP_PROPERTY, top);
        }
    }

    /** Re-anchor while the panel is open: a width change re-flows the track, and the capsule's height with it. */
    _watchTrack(open) {
        if (!open) {
            if (this.trackObserver) this.trackObserver.disconnect();
            this.trackObserver = null;
            return;
        }
        if (this.trackObserver || typeof globalThis.ResizeObserver !== "function") return;
        const panel = this.nodes?.panel;
        const root = panel?.parentElement;
        if (!root) return;
        this.trackObserver = new globalThis.ResizeObserver(() => this._anchorPanel());
        this.trackObserver.observe(root);
        const anchor = this._anchorTarget(root);
        if (anchor) this.trackObserver.observe(anchor);
        const track = root.querySelector(".openclaw-tabs");
        if (track && track !== anchor) this.trackObserver.observe(track);
    }

    render() {
        const badge = this.nodes?.badge;
        const panel = this.nodes?.panel;
        const list = this.nodes?.list;
        if (!badge || !panel || !list) return;

        const activeEntries = this.snapshot.filter((entry) => !entry.dismissed_at);
        const unreadCount = activeEntries.filter((entry) => !entry.acknowledged_at).length;
        badge.textContent = unreadCount > 99 ? "99+" : String(unreadCount);
        badge.hidden = unreadCount <= 0;
        panel.hidden = !this.notificationsOpen;
        if (this.notificationsOpen) this._anchorPanel();
        this._watchTrack(this.notificationsOpen);

        if (activeEntries.length === 0) {
            list.innerHTML = '<div class="openclaw-notification-empty">No active operator notifications.</div>';
            return;
        }

        list.innerHTML = activeEntries.map((entry) => {
            const escapedId = escapeHtml(entry.id);
            const escapedMessage = escapeHtml(entry.message || "");
            const escapedSource = escapeHtml(entry.source || "system");
            const escapedSeverity = escapeHtml(entry.severity || "info");
            const escapedActionLabel = escapeHtml(entry.action?.label || "Open");
            const countHtml = entry.count > 1
                ? `<span class="openclaw-notification-count">x${escapeHtml(entry.count)}</span>`
                : "";
            const actionHtml = entry.action?.type && entry.action?.payload
                ? `<button type="button" class="openclaw-btn openclaw-btn-sm" data-notification-action="open" data-notification-id="${escapedId}" aria-label="Open notification action for ${escapedMessage}">${escapedActionLabel}</button>`
                : "";
            const ackLabel = entry.acknowledged_at ? "Acknowledged" : "Acknowledge";
            const ackDisabled = entry.acknowledged_at ? "disabled" : "";

            return `
                <div class="openclaw-notification-item openclaw-notification-${escapedSeverity}">
                    <div class="openclaw-notification-meta">
                        <span class="openclaw-notification-source">${escapedSource}</span>
                        <span class="openclaw-notification-time">${escapeHtml(formatNotificationTime(entry.updated_at))}</span>
                    </div>
                    <div class="openclaw-notification-message">${escapedMessage}</div>
                    <div class="openclaw-notification-footer">
                        <div class="openclaw-notification-state">
                            <span class="openclaw-notification-severity">${escapedSeverity}</span>
                            ${countHtml}
                        </div>
                        <div class="openclaw-notification-actions">
                            ${actionHtml}
                            <button type="button" class="openclaw-btn openclaw-btn-sm" data-notification-action="ack" data-notification-id="${escapedId}" aria-label="Acknowledge notification: ${escapedMessage}" ${ackDisabled}>${ackLabel}</button>
                            <button type="button" class="openclaw-btn openclaw-btn-sm openclaw-btn-danger" data-notification-action="dismiss" data-notification-id="${escapedId}" aria-label="Dismiss notification: ${escapedMessage}">Dismiss</button>
                        </div>
                    </div>
                </div>
            `;
        }).join("");
    }

    dispose() {
        this._watchTrack(false);
        if (typeof this.unsubscribe === "function") {
            this.unsubscribe();
            this.unsubscribe = null;
        }
    }
}
