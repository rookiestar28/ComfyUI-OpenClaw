
/**
 * Shared Utilities for Moltbot UI
 */
import { openclawNotifications } from "./openclaw_notifications.js";
import { applyOpenClawTheme } from "./openclaw_theme.js";
import { createAlertIcon } from "./openclaw_icons.js";

/**
 * Simple DOM factory helper.
 * @param {string} tag - HTML tag name
 * @param {string} className - Optional class name
 * @param {string} text - Optional text content
 */
export function makeEl(tag, className = "", text = "") {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null && text !== "") {
        el.textContent = text;
    }
    return el;
}

/**
 * Build a DOM element from a small declarative option bag.
 * Text is assigned with textContent; this helper intentionally has no raw HTML path.
 *
 * @param {string} tag
 * @param {{
 *   className?: string|string[],
 *   text?: string|number|boolean|null,
 *   attrs?: Record<string, string|number|boolean|null|undefined>,
 *   dataset?: Record<string, string|number|boolean|null|undefined>,
 *   children?: Array<Node|null|undefined>|Node|null|undefined,
 * }} options
 * @returns {HTMLElement}
 */
export function createDomElement(tag, options = {}) {
    const el = document.createElement(tag);
    const className = options.className;
    if (Array.isArray(className)) {
        el.className = className.filter(Boolean).join(" ");
    } else if (className) {
        el.className = String(className);
    }

    if (options.text !== undefined && options.text !== null) {
        el.textContent = String(options.text);
    }

    Object.entries(options.attrs || {}).forEach(([name, value]) => {
        if (value === undefined || value === null) return;
        el.setAttribute(name, String(value));
    });

    Object.entries(options.dataset || {}).forEach(([name, value]) => {
        if (value === undefined || value === null) return;
        el.dataset[name] = String(value);
    });

    appendChildren(el, options.children || []);
    return el;
}

/**
 * Append only real DOM nodes, allowing callers to keep optional branches concise.
 * @param {Node} parent
 * @param {Array<Node|null|undefined>|Node|null|undefined} children
 * @returns {Node}
 */
export function appendChildren(parent, children = []) {
    const items = Array.isArray(children) ? children : [children];
    items.flat().forEach((child) => {
        if (child instanceof Node) {
            parent.appendChild(child);
        }
    });
    return parent;
}

/**
 * Query a required descendant and fail with stable owner context when missing.
 * @template {Element} T
 * @param {ParentNode|null|undefined} root
 * @param {string} selector
 * @param {string} owner
 * @returns {T}
 */
export function queryRequired(root, selector, owner = "OpenClaw UI") {
    const found = root && typeof root.querySelector === "function"
        ? root.querySelector(selector)
        : null;
    if (!found) {
        throw new Error(`${owner} missing required selector: ${selector}`);
    }
    return found;
}

/**
 * F63: prefer canonical `openclaw-*` classes when both legacy and canonical
 * variants are present on the same node.
 */
export function normalizeLegacyClassTokens(className = "") {
    const tokens = String(className)
        .split(/\s+/)
        .map((token) => token.trim())
        .filter(Boolean);
    const canonical = new Set(
        tokens.filter((token) => token.startsWith("openclaw-"))
    );
    const seen = new Set();
    const normalized = [];

    tokens.forEach((token) => {
        if (token.startsWith("moltbot-")) {
            const suffix = token.slice("moltbot-".length);
            if (canonical.has(`openclaw-${suffix}`)) {
                return;
            }
        }
        if (seen.has(token)) {
            return;
        }
        seen.add(token);
        normalized.push(token);
    });

    return normalized.join(" ");
}

export function normalizeLegacyClassNames(root) {
    if (!root) return root;
    const nodes = [];
    if (typeof root.className === "string") {
        nodes.push(root);
    }
    if (typeof root.querySelectorAll === "function") {
        nodes.push(...root.querySelectorAll("[class]"));
    }

    nodes.forEach((node) => {
        if (typeof node.className !== "string") return;
        const normalized = normalizeLegacyClassTokens(node.className);
        if (normalized !== node.className) {
            node.className = normalized;
        }
    });

    return root;
}

/**
 * R154: derive runtime legacy aliases from canonical class tokens so templates
 * do not need to hand-author duplicate `openclaw-*` + `moltbot-*` markup.
 */
export function buildLegacyAliasClassTokens(className = "") {
    const canonicalTokens = normalizeLegacyClassTokens(className)
        .split(/\s+/)
        .map((token) => token.trim())
        .filter(Boolean);
    const seen = new Set(canonicalTokens);
    const combined = [...canonicalTokens];

    canonicalTokens.forEach((token) => {
        if (!token.startsWith("openclaw-")) {
            return;
        }
        const legacy = `moltbot-${token.slice("openclaw-".length)}`;
        if (seen.has(legacy)) {
            return;
        }
        seen.add(legacy);
        combined.push(legacy);
    });

    return combined.join(" ");
}

export function applyLegacyClassAliases(root) {
    if (!root) return root;
    const nodes = [];
    if (typeof root.className === "string") {
        nodes.push(root);
    }
    if (typeof root.querySelectorAll === "function") {
        nodes.push(...root.querySelectorAll("[class]"));
    }

    nodes.forEach((node) => {
        if (typeof node.className !== "string") return;
        const withAliases = buildLegacyAliasClassTokens(node.className);
        if (withAliases !== node.className) {
            node.className = withAliases;
        }
    });

    return root;
}

/**
 * Set or clear one canonical `openclaw-*` class together with its `moltbot-*` legacy twin.
 *
 * CRITICAL: every mounted pane carries both spellings (applyLegacyClassAliases), and the legacy sheet is
 * imported after the core sheet, so a runtime class write that moves only the canonical token leaves the
 * previous state painted through the twin and the new state painted by the legacy base rule. Write state
 * classes through this helper, never with a bare classList call on the canonical token.
 * @param {Element} element
 * @param {string} canonicalToken must start with `openclaw-`
 * @param {boolean} enabled
 */
export function setCanonicalClassWithLegacyTwin(element, canonicalToken, enabled) {
    if (
        typeof canonicalToken !== "string" ||
        !canonicalToken.startsWith("openclaw-") ||
        canonicalToken.length === "openclaw-".length
    ) {
        throw new TypeError("canonicalToken must be a non-empty openclaw-* class token");
    }
    const legacyToken = `moltbot-${canonicalToken.slice("openclaw-".length)}`;
    if (enabled) {
        element.classList.add(canonicalToken, legacyToken);
    } else {
        element.classList.remove(canonicalToken, legacyToken);
    }
}

/**
 * Lightweight toast helper for UI feedback.
 * @param {string} message
 * @param {"info"|"error"|"success"|"warning"} variant
 */
export function showToast(message, variant = "info", options = {}) {
    const toast = document.createElement("div");
    toast.className = `openclaw-toast moltbot-toast openclaw-toast-${variant} moltbot-toast-${variant}`;
    toast.textContent = message;
    toast.style.position = "fixed";
    toast.style.right = "16px";
    toast.style.bottom = "16px";
    toast.style.padding = "8px 12px";
    toast.style.zIndex = "9999";
    // A toast lives on the body, outside the sidebar root, so it takes the sidebar's resolved theme itself.
    applyOpenClawTheme(toast, document, window);
    document.body.appendChild(toast);

    const shouldPersist = options.persist != null ? Boolean(options.persist) : variant === "error";
    if (shouldPersist) {
        openclawNotifications.notify({
            severity: variant,
            message,
            source: options.source || "toast",
            dedupeKey: options.dedupeKey,
            action: options.action,
            metadata: options.metadata,
        });
    }

    setTimeout(() => {
        toast.remove();
    }, Number.isFinite(options.durationMs) ? options.durationMs : 2500);
}

/**
 * Display an error message within a container.
 * Looks for an existing .openclaw-error-box (legacy: .moltbot-error-box), or creates one at the top.
 */
export function showError(container, message) {
    let errorBox = container.querySelector('.openclaw-error-box');

    if (!errorBox) {
        // Try to find one by ID pattern if specific class missing? No, stick to class.
        // If not found, inject at top of panel
        const panel = container.querySelector('.openclaw-panel') || container;
        errorBox = document.createElement("div");
        errorBox.className = "openclaw-error-box moltbot-error-box";
        // Insert after panel header or at top
        const header = panel.querySelector('.openclaw-section-header');
        if (header && header.nextSibling) {
            panel.insertBefore(errorBox, header.nextSibling);
        } else {
            panel.prepend(errorBox);
        }
    }

    // The box is the card error banner: an alert icon and the message in its own span. The message goes in as text, never
    // as markup, and a second message replaces the first instead of stacking another icon.
    const text = document.createElement("span");
    text.className = "openclaw-error-text";
    text.textContent = message;
    errorBox.replaceChildren(createAlertIcon(16), text);
    errorBox.setAttribute("role", "alert");
    // IMPORTANT: "flex", not "block": the box is a row (icon, text) in the sheet, and an inline block would stack them.
    errorBox.style.display = "flex";

    // Auto-scroll to error
    errorBox.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

/**
 * Clear error message in container.
 */
export function clearError(container) {
    const errorBox = container.querySelector('.openclaw-error-box');
    if (errorBox) {
        errorBox.style.display = "none";
        errorBox.replaceChildren();
    }
}

/**
 * Copy text to clipboard and show ephemeral tooltip/toast
 */
export async function copyToClipboard(text, btnElement) {
    try {
        await navigator.clipboard.writeText(text);

        // Show feedback on button
        const origText = btnElement.textContent;
        btnElement.textContent = "Copied!";
        btnElement.classList.add("openclaw-btn-success", "moltbot-btn-success");

        setTimeout(() => {
            btnElement.textContent = origText;
            btnElement.classList.remove("openclaw-btn-success", "moltbot-btn-success");
        }, 1500);

    } catch (err) {
        console.error("Failed to copy:", err);
        alert("Failed to copy to clipboard");
    }
}

/**
 * R55: Safe JSON parse helper with deterministic fallback semantics.
 */
export function parseJsonSafe(raw, fallbackValue = null) {
    if (typeof raw !== "string") {
        return {
            ok: false,
            value: fallbackValue,
            error: new Error("json_input_must_be_string"),
        };
    }
    try {
        return { ok: true, value: JSON.parse(raw), error: null };
    } catch (error) {
        return { ok: false, value: fallbackValue, error };
    }
}

/**
 * R55: Parse JSON or throw with a consistent message.
 */
export function parseJsonOrThrow(raw, message = "Invalid JSON") {
    const parsed = parseJsonSafe(raw);
    if (parsed.ok) return parsed.value;
    const suffix = parsed.error?.message ? `: ${parsed.error.message}` : "";
    throw new Error(`${message}${suffix}`);
}

/**
 * R55: Link an external AbortSignal to a local AbortController.
 * Returns a cleanup function to remove listeners.
 */
export function linkAbortSignal(externalSignal, controller, onAbort = null) {
    if (!externalSignal || !controller) {
        return () => { };
    }

    const handleAbort = () => {
        if (typeof onAbort === "function") onAbort();
        controller.abort();
    };

    if (externalSignal.aborted) {
        handleAbort();
        return () => { };
    }

    externalSignal.addEventListener("abort", handleAbort, { once: true });
    return () => externalSignal.removeEventListener("abort", handleAbort);
}

/**
 * R55: Normalize abort error detection across modules.
 */
export function isAbortError(err) {
    return Boolean(err && err.name === "AbortError");
}

/**
 * R38-Lite: Create a shared request lifecycle controller for staged loading + elapsed timer + cancel.
 *
 * @param {HTMLElement} container
 * @param {object} selectors
 * @param {string} selectors.loading
 * @param {string} selectors.runButton
 * @param {string} selectors.stage
 * @param {string} selectors.elapsed
 * @param {{ runButton?: "hide" | "disable" }} [options] "disable" keeps the run button visible and disables it while
 *   a request runs; anything else hides it (the default).
 */
export function createRequestLifecycleController(container, selectors, options = {}) {
    // GUARD: with { runButton: "disable" } the run button stays visible and is disabled while a request runs. The
    // button's `disabled` value from before the FIRST begin is recorded once and restored by end() (which cancel()
    // uses), never forced to false: a button that was disabled for its own reason (for example, no provider
    // configured) must still be disabled after a run or a cancel, and a second begin() while a request is running
    // (it aborts the first) must not record the disabled state the first begin set. Any other value, including a
    // missing one, keeps the default: the button is hidden while running and shown as a block afterwards.
    const disableRunButton = options?.runButton === "disable";
    const loadingEl = container.querySelector(selectors.loading);
    const runBtnEl = container.querySelector(selectors.runButton);
    const stageEl = container.querySelector(selectors.stage);
    const elapsedEl = container.querySelector(selectors.elapsed);

    let abortController = null;
    let timerInterval = null;
    let startTime = 0;

    let priorDisabled = null;

    const showLoading = (show) => {
        if (loadingEl) loadingEl.style.display = show ? "block" : "none";
        if (!runBtnEl) return;
        if (!disableRunButton) {
            runBtnEl.style.display = show ? "none" : "block";
            return;
        }
        if (show) {
            if (priorDisabled === null) priorDisabled = runBtnEl.disabled;
            runBtnEl.disabled = true;
        } else if (priorDisabled !== null) {
            runBtnEl.disabled = priorDisabled;
            priorDisabled = null;
        }
    };

    const stopTimer = () => {
        if (timerInterval) {
            clearInterval(timerInterval);
            timerInterval = null;
        }
    };

    const setStage = (text) => {
        if (stageEl) stageEl.textContent = text;
    };

    const startTimer = () => {
        startTime = Date.now();
        if (elapsedEl) elapsedEl.textContent = "Elapsed: 0s";
        stopTimer();
        timerInterval = setInterval(() => {
            if (!elapsedEl) return;
            const elapsed = Math.floor((Date.now() - startTime) / 1000);
            elapsedEl.textContent = `Elapsed: ${elapsed}s`;
        }, 500);
    };

    const begin = (initialStage = "Preparing request...") => {
        if (abortController) {
            abortController.abort();
        }
        abortController = new AbortController();
        setStage(initialStage);
        showLoading(true);
        startTimer();
        return abortController.signal;
    };

    const end = () => {
        stopTimer();
        showLoading(false);
        abortController = null;
    };

    const cancel = () => {
        if (!abortController) return false;
        abortController.abort();
        end();
        return true;
    };

    return {
        begin,
        end,
        cancel,
        setStage,
    };
}
