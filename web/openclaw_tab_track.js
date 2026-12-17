import { balancedColumns, keyMinWidth, maxColumns } from "./openclaw_tab_grid.js";

// Navigation track controller: measures the widest key label and the track's inner width, then sets ONE custom
// property, the column count, that the track's grid reads. Layout stays in CSS; this module only supplies the number.
//
// CRITICAL: measure label.scrollWidth (the natural width), never getBoundingClientRect() of the key or the label.
// The label is ellipsised inside a constrained key, so a rendered width would shrink with the grid and the count
// would then collapse (a feedback loop). scrollWidth keeps the natural width however narrow the key is drawn.
// CRITICAL: write the property only when it changes. The observer also reports height changes, and every column
// change moves the track's height; an unconditional write would re-trigger the observer.

export const NAV_COLUMNS_PROPERTY = "--openclaw-nav-columns";
const FALLBACK_TRACK_PADDING = 4;

function isShown(element, windowRef) {
    if (element.hidden || element.style.display === "none") return false;
    const computed = typeof windowRef.getComputedStyle === "function" ? windowRef.getComputedStyle(element) : null;
    return !(computed && computed.display === "none");
}

function paddingOf(track, windowRef) {
    const computed = typeof windowRef.getComputedStyle === "function" ? windowRef.getComputedStyle(track) : null;
    const left = computed ? Number.parseFloat(computed.paddingLeft) : Number.NaN;
    const right = computed ? Number.parseFloat(computed.paddingRight) : Number.NaN;
    return (Number.isFinite(left) ? left : FALLBACK_TRACK_PADDING) + (Number.isFinite(right) ? right : FALLBACK_TRACK_PADDING);
}

function naturalLabelWidth(key) {
    const label = key.querySelector(".openclaw-tab-label");
    return Math.ceil((label || key).scrollWidth || 0);
}

/**
 * @param {HTMLElement} track The element holding the navigation keys.
 * @param {{ windowRef?: object, documentRef?: object }=} options Injected for tests; default to the globals.
 */
export function createTabTrackController(track, { windowRef = globalThis, documentRef = globalThis.document } = {}) {
    let lastWritten = null;

    function refresh() {
        const clientWidth = track.clientWidth;
        if (!clientWidth) return null; // not laid out or hidden: keep the last count
        const keys = Array.from(track.children).filter((key) => isShown(key, windowRef));
        const widest = keys.reduce((widest, key) => Math.max(widest, naturalLabelWidth(key)), 0);
        const keyWidth = keyMinWidth(widest);
        const trackInnerWidth = Math.max(0, clientWidth - paddingOf(track, windowRef));
        const most = maxColumns({ trackInnerWidth, keyWidth });
        const columns = balancedColumns(keys.length, most);
        if (columns !== lastWritten || track.style.getPropertyValue(NAV_COLUMNS_PROPERTY) !== String(columns)) {
            track.style.setProperty(NAV_COLUMNS_PROPERTY, String(columns));
            lastWritten = columns;
        }
        return { keyWidth, columns, count: keys.length };
    }

    // Older hosts may lack the observer or the font API; the track then keeps the count from the last refresh.
    const observer = typeof windowRef.ResizeObserver === "function" ? new windowRef.ResizeObserver(() => { refresh(); }) : null;
    if (observer) observer.observe(track);

    const fonts = documentRef && documentRef.fonts ? documentRef.fonts : null;
    const onFontsDone = () => { refresh(); };
    if (fonts) {
        if (fonts.ready && typeof fonts.ready.then === "function") fonts.ready.then(onFontsDone, () => {});
        if (typeof fonts.addEventListener === "function") fonts.addEventListener("loadingdone", onFontsDone);
    }

    function dispose() {
        if (observer) observer.disconnect();
        if (fonts && typeof fonts.removeEventListener === "function") fonts.removeEventListener("loadingdone", onFontsDone);
    }

    return { refresh, dispose };
}
