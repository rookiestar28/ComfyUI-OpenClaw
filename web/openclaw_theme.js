/**
 * Theme resolution for the OpenClaw sidebar.
 *
 * The sidebar follows the host theme (light or dark) without owning any host element: this module only reads
 * host signals and writes one attribute on the sidebar container.
 */

const THEME_ATTRIBUTE = "data-openclaw-theme";
const MENU_COLOR_PROPERTY = "--comfy-menu-bg";
const DARK_CLASS = "dark-theme";

/**
 * Read the decisive scheme out of a computed `color-scheme` value.
 * Only an unambiguous "light" or "dark" (optionally with `only`) decides; "normal" and combined values do not.
 * @param {unknown} value
 * @returns {"light"|"dark"|""}
 */
function schemeFromColorScheme(value) {
    if (typeof value !== "string") return "";
    const tokens = value.trim().toLowerCase().split(/\s+/).filter((token) => token && token !== "only");
    if (tokens.length !== 1) return "";
    return tokens[0] === "light" || tokens[0] === "dark" ? tokens[0] : "";
}

/**
 * @param {Element|null|undefined} element
 * @returns {boolean}
 */
function hasDarkClass(element) {
    return Boolean(element && element.classList && element.classList.contains(DARK_CLASS));
}

/**
 * Parse a CSS colour as the host exposes it (hex or rgb()/rgba()) into [r, g, b] bytes.
 * Anything else, and any fully transparent colour, is unreadable.
 * @param {string} value
 * @returns {number[]|null}
 */
function parseColor(value) {
    const text = String(value || "").trim().toLowerCase();
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(text);
    if (hex) {
        const digits = hex[1].length === 3 ? [...hex[1]].map((digit) => digit + digit).join("") : hex[1];
        return [0, 2, 4].map((offset) => parseInt(digits.slice(offset, offset + 2), 16));
    }
    const rgb = /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/.exec(text);
    if (rgb) {
        const alpha = rgb[4] === undefined ? 1 : parseFloat(rgb[4]) / (rgb[4].endsWith("%") ? 100 : 1);
        if (!(alpha > 0)) return null;
        return [rgb[1], rgb[2], rgb[3]].map((part) => Math.min(255, parseInt(part, 10)));
    }
    return null;
}

/**
 * sRGB relative luminance (WCAG), 0 for black and 1 for white.
 * @param {number[]} rgb
 * @returns {number}
 */
function relativeLuminance(rgb) {
    const [r, g, b] = rgb.map((channel) => {
        const unit = channel / 255;
        return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Resolve the host theme. Order: the computed `color-scheme` on :root, a `dark-theme` class on html or body,
 * the relative luminance of the computed `--comfy-menu-bg` (light above 0.5), otherwise dark.
 * @param {Document|null|undefined} doc
 * @param {{getComputedStyle?: Function}|null|undefined} view
 * @returns {"light"|"dark"}
 */
export function resolveOpenClawTheme(doc, view) {
    let computed = null;
    try {
        if (doc && doc.documentElement && view && typeof view.getComputedStyle === "function") {
            computed = view.getComputedStyle(doc.documentElement);
        }
    } catch {
        computed = null;
    }

    const scheme = schemeFromColorScheme(computed && computed.colorScheme);
    if (scheme) return scheme;

    if (doc && (hasDarkClass(doc.documentElement) || hasDarkClass(doc.body))) return "dark";

    if (computed && typeof computed.getPropertyValue === "function") {
        const rgb = parseColor(computed.getPropertyValue(MENU_COLOR_PROPERTY));
        if (rgb) return relativeLuminance(rgb) > 0.5 ? "light" : "dark";
    }
    return "dark";
}

/**
 * Write the resolved theme on one OpenClaw-owned element (the sidebar container or an owned surface), never on a
 * host element.
 * @param {Element|null|undefined} container
 * @param {Document} doc
 * @param {{getComputedStyle?: Function}} view
 * @returns {"light"|"dark"}
 */
export function applyOpenClawTheme(container, doc = globalThis.document, view = globalThis.window) {
    const theme = resolveOpenClawTheme(doc, view);
    if (container && container.getAttribute(THEME_ATTRIBUTE) !== theme) {
        container.setAttribute(THEME_ATTRIBUTE, theme);
    }
    return theme;
}

/**
 * Apply the theme now and again whenever the host changes an attribute on html or body.
 * It never polls. The returned disposer stops observing and may be called more than once.
 * @param {Element} container
 * @param {Document} doc
 * @param {{getComputedStyle?: Function}} view
 * @param {typeof MutationObserver} ObserverClass
 * @param {{stopWhenDetached?: boolean}} options stopWhenDetached: stop observing on the first host change that finds
 *   the element no longer in the document (a surface removed by a path that never called the disposer)
 * @returns {() => void}
 */
export function observeOpenClawTheme(
    container,
    doc = globalThis.document,
    view = globalThis.window,
    ObserverClass = globalThis.MutationObserver,
    { stopWhenDetached = false } = {},
) {
    applyOpenClawTheme(container, doc, view);
    if (typeof ObserverClass !== "function" || !doc) return () => {};

    let stopped = false;
    const stop = () => {
        if (stopped) return;
        stopped = true;
        observer.disconnect();
    };
    const observer = new ObserverClass(() => {
        // CRITICAL: a bound surface that was removed without its release (a re-render, an unmount) must not stay
        // observed, or the observer keeps the detached element and its markup alive for the life of the page.
        if (stopWhenDetached && !container.isConnected) {
            stop();
            return;
        }
        applyOpenClawTheme(container, doc, view);
    });
    const options = { attributes: true };
    observer.observe(doc.documentElement, options);
    observer.observe(doc.body, options);

    return stop;
}

const BOUND_SURFACES = new WeakMap();

/**
 * Theme an OpenClaw-owned surface that lives outside the sidebar root (a modal overlay, the floating panel) and keep
 * it in step with the host until it is released. Never call this with a host element. A surface bound twice is
 * released first, so it holds one observer.
 * @param {Element} element
 * @param {Document} doc
 * @param {{getComputedStyle?: Function}} view
 * @returns {() => void} the release function
 */
export function bindOpenClawTheme(element, doc = globalThis.document, view = globalThis.window) {
    releaseOpenClawTheme(element);
    const stop = observeOpenClawTheme(element, doc, view, globalThis.MutationObserver, { stopWhenDetached: true });
    BOUND_SURFACES.set(element, stop);
    return () => releaseOpenClawTheme(element);
}

/**
 * Stop keeping a bound surface in step with the host. Safe on a surface that was never bound.
 * @param {Element|null|undefined} element
 */
export function releaseOpenClawTheme(element) {
    if (!element) return;
    const stop = BOUND_SURFACES.get(element);
    if (stop) {
        BOUND_SURFACES.delete(element);
        stop();
    }
}
