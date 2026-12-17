import { createAlertIcon, createCheckCircleIcon, createCloseIcon, createInfoIcon } from "./openclaw_icons.js";
import { openclawNotifications } from "./openclaw_notifications.js";

const SEVERITY_ICONS = {
    error: createAlertIcon,
    warning: createAlertIcon,
    success: createCheckCircleIcon,
    info: createInfoIcon,
};

export class OpenClawBannerManager {
    constructor({ notifications = openclawNotifications, onAction = null } = {}) {
        this.notifications = notifications;
        this.onAction = onAction;
        this.container = null;
        this.timer = null;
    }

    bind(container, onAction) {
        this.container = container;
        this.onAction = typeof onAction === "function" ? onAction : this.onAction;
    }

    /**
     * Put a new banner element into the shared slot and report whether it found one.
     *
     * IMPORTANT: the slot is directly below the tab track and above the page content. The title bar and the track are
     * one layer of chrome, and a banner placed after the header (the first version of this slot) renders between
     * them and splits it. The banner is a child of the sidebar root, not of the page content, so a tab switch (which
     * only replaces the content) leaves it where it is. Do not put it back after the header.
     */
    _placeBanner(bannerEl) {
        const track = this.container.querySelector(".openclaw-tabs");
        if (track) {
            track.after(bannerEl);
            return true;
        }
        const content = this.container.querySelector(".openclaw-content");
        if (content) {
            content.before(bannerEl);
            return true;
        }
        const header = this.container.querySelector(".openclaw-header");
        if (!header) return false;
        header.after(bannerEl);
        return true;
    }

    showBanner(banner) {
        if (!this.container) return;

        let normalized = banner;
        if (arguments.length > 1 && typeof arguments[0] === "string") {
            normalized = {
                severity: arguments[0],
                message: arguments[1],
                id: `legacy_${Date.now()}`,
                ttl_ms: 5000,
            };
        }

        const {
            id,
            severity,
            message,
            ttl_ms,
            action,
            dismissible = true,
        } = normalized;

        const currentBanner = this.container.querySelector(".openclaw-banner");
        if (currentBanner) {
            const currentSeverity = currentBanner.dataset.severity;
            const sameId = currentBanner.dataset.id === id;
            const isCurrentError = currentSeverity === "error";
            const isNewError = severity === "error";
            if (isCurrentError && !isNewError && !sameId) {
                return;
            }
        }

        if (this.timer) {
            clearTimeout(this.timer);
            this.timer = null;
        }

        let bannerEl = currentBanner;
        if (!bannerEl) {
            bannerEl = document.createElement("div");
            if (!this._placeBanner(bannerEl)) return;
        }

        bannerEl.className = `openclaw-banner openclaw-banner-${severity}`;
        bannerEl.dataset.id = id;
        bannerEl.dataset.severity = severity;
        bannerEl.innerHTML = "";
        // Error and warning interrupt (role alert); success and info only report (role status).
        bannerEl.setAttribute("role", severity === "error" || severity === "warning" ? "alert" : "status");

        bannerEl.appendChild((SEVERITY_ICONS[severity] || createInfoIcon)(16));

        const messageNode = document.createElement("span");
        messageNode.textContent = message;
        bannerEl.appendChild(messageNode);

        if (action) {
            const button = document.createElement("button");
            button.className = "openclaw-banner-action";
            button.textContent = action.label;
            button.addEventListener("click", () => {
                if (this.onAction) this.onAction(action);
            });
            bannerEl.appendChild(button);
        }

        if (dismissible) {
            const close = document.createElement("button");
            close.type = "button";
            close.className = "openclaw-banner-close";
            close.setAttribute("aria-label", "Dismiss");
            close.appendChild(createCloseIcon(14));
            close.addEventListener("click", () => {
                bannerEl.remove();
                if (this.timer) {
                    clearTimeout(this.timer);
                    this.timer = null;
                }
            });
            bannerEl.appendChild(close);
        }

        if (ttl_ms > 0) {
            this.timer = setTimeout(() => {
                if (bannerEl.isConnected) bannerEl.remove();
            }, ttl_ms);
        }

        const shouldPersist = normalized.persist != null
            ? Boolean(normalized.persist)
            : severity === "warning" || severity === "error";
        if (shouldPersist) {
            this.notifications.notify({
                id: `banner_${id || severity}`,
                severity,
                message,
                source: normalized.source || "banner",
                dedupeKey: `banner:${id || `${severity}:${message}`}`,
                action,
                metadata: {
                    ttl_ms: ttl_ms || 0,
                },
            });
        }
    }
}
