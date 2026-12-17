// Chrome height controller: measures the capsule that holds the title bar and the tab track, and writes ONE custom
// property, the y where free page content may start, on the sidebar root. The capsule floats above the page (out of
// the page's flow), so every page pads its first content by this number. Layout stays in CSS; this module only supplies
// the number.
//
// Definition: the capsule's border-box height plus its top inset (the capsule is positioned that far from the root's top
// edge). Read offsetHeight, which is the border box and does not move with the pointer or with zoom.
// CRITICAL: write the property only when it changes. The observer reports every resize of the capsule, and a write on
// the root must never feed back into the capsule's own size.

export const CHROME_HEIGHT_PROPERTY = "--openclaw-chrome-height";
const FALLBACK_INSET = 8;

function insetOf(chrome, windowRef) {
    const computed = typeof windowRef.getComputedStyle === "function" ? windowRef.getComputedStyle(chrome) : null;
    const top = computed ? Number.parseFloat(computed.top) : Number.NaN;
    return Number.isFinite(top) ? top : FALLBACK_INSET;
}

/**
 * @param {HTMLElement} chrome The capsule element; its parent is the sidebar root that carries the property.
 * @param {{ windowRef?: object }=} options Injected for tests; defaults to the global.
 */
export function createChromeHeightController(chrome, { windowRef = globalThis } = {}) {
    function refresh() {
        const root = chrome.parentElement;
        if (!root) return null;
        const height = chrome.offsetHeight;
        if (!height) return null; // not laid out or hidden: keep the last value
        const value = height + insetOf(chrome, windowRef);
        const text = `${value}px`;
        if (root.style.getPropertyValue(CHROME_HEIGHT_PROPERTY) !== text) root.style.setProperty(CHROME_HEIGHT_PROPERTY, text);
        return value;
    }

    // Older hosts may lack the observer; the page then keeps the stylesheet's fallback until the next refresh.
    const observer = typeof windowRef.ResizeObserver === "function" ? new windowRef.ResizeObserver(() => { refresh(); }) : null;
    if (observer) observer.observe(chrome);

    function dispose() {
        if (observer) observer.disconnect();
    }

    return { refresh, dispose };
}
