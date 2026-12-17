// Small inline SVG icons built by DOM calls (no markup string, nothing to escape). They draw in the current text
// colour and do not depend on an icon font that the host may not load.
//
// CRITICAL: keep the lock icon's accessible name. The lock used to be an emoji inside the label text, which screen
// readers announced; an SVG without role="img" and aria-label would silently drop that information.

const SVG_NS = "http://www.w3.org/2000/svg";
const CHEVRON_DOWN = "m6 9 6 6 6-6";
const CHEVRON_RIGHT = "m9 6 6 6-6 6";

function svgElement(name, attributes) {
    const element = document.createElementNS(SVG_NS, name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    return element;
}

function iconRoot(size, extra = {}) {
    return svgElement("svg", {
        width: String(size),
        height: String(size),
        viewBox: "0 0 24 24",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "2",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        ...extra,
    });
}

/** The lock marker of an env-overridden setting. */
export function createLockIcon() {
    const icon = iconRoot(12, { role: "img", "aria-label": "Locked (env override)" });
    icon.appendChild(svgElement("rect", { x: "3", y: "11", width: "18", height: "11", rx: "2" }));
    icon.appendChild(svgElement("path", { d: "M7 11V7a5 5 0 0 1 10 0v4" }));
    return icon;
}

/** The disclosure chevron: a span (the settings code finds it as the header's last span) holding a decorative SVG. */
export function createDisclosureChevron(expanded, size = 12) {
    const toggle = document.createElement("span");
    // The data hook is how the settings code finds the chevron; never rely on its position among the siblings.
    toggle.setAttribute("data-disclosure", "chevron");
    const icon = iconRoot(size, { "aria-hidden": "true", focusable: "false" });
    icon.appendChild(svgElement("path", { d: expanded ? CHEVRON_DOWN : CHEVRON_RIGHT }));
    toggle.appendChild(icon);
    return toggle;
}

/** A decorative cross for remove buttons; the button that holds it carries the accessible name. */
export function createCloseIcon(size = 12) {
    const icon = iconRoot(size, { "aria-hidden": "true", focusable: "false" });
    icon.appendChild(svgElement("path", { d: "M18 6 6 18M6 6l12 12" }));
    return icon;
}

/**
 * The close glyph of the legacy floating panel: a 12 px cross drawn in the current text colour. It is not the
 * 24-unit `createCloseIcon`: the stroke is thicker at this size. The button that holds it carries the accessible name.
 */
export function createFloatingCloseIcon() {
    const icon = svgElement("svg", {
        width: "12",
        height: "12",
        viewBox: "0 0 12 12",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.5",
        "stroke-linecap": "round",
        "aria-hidden": "true",
        focusable: "false",
    });
    icon.appendChild(svgElement("path", { d: "M2.5 2.5l7 7M9.5 2.5l-7 7" }));
    return icon;
}

/** A decorative up-right arrow for links that open another site; the link that holds it carries the accessible name. */
export function createExternalLinkIcon(size = 12) {
    const icon = iconRoot(size, { "aria-hidden": "true", focusable: "false" });
    icon.appendChild(svgElement("path", { d: "M7 17 17 7M9 7h8v8" }));
    return icon;
}

/** A decorative counter-clockwise arrow for replay buttons; the button that holds it carries the accessible name. */
export function createReplayIcon(size = 16) {
    const icon = iconRoot(size, { "aria-hidden": "true", focusable: "false" });
    icon.appendChild(svgElement("path", { d: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" }));
    icon.appendChild(svgElement("path", { d: "M3 3v5h5" }));
    return icon;
}

const ACTION_ICON_ATTRIBUTES = { "aria-hidden": "true", focusable: "false", "stroke-width": "1.8" };

/** Decorative 16 px line icons for the Parameter Lab actions; the button that holds one carries the label. */
export function createHistoryIcon(size = 16) {
    const icon = iconRoot(size, ACTION_ICON_ATTRIBUTES);
    icon.appendChild(svgElement("path", { d: "M3 12a9 9 0 1 0 3-6.7L3 8" }));
    icon.appendChild(svgElement("path", { d: "M3 3v5h5M12 7v5l3 2" }));
    return icon;
}

export function createScaleIcon(size = 16) {
    const icon = iconRoot(size, ACTION_ICON_ATTRIBUTES);
    icon.appendChild(svgElement("path", { d: "M12 3v18M7 21h10M5 7h14M5 7l-3 7a3 3 0 0 0 6 0L5 7ZM19 7l-3 7a3 3 0 0 0 6 0l-3-7Z" }));
    return icon;
}

export function createPlusIcon(size = 16) {
    const icon = iconRoot(size, ACTION_ICON_ATTRIBUTES);
    icon.appendChild(svgElement("path", { d: "M12 5v14M5 12h14" }));
    return icon;
}

export function createCompassIcon(size = 16) {
    const icon = iconRoot(size, ACTION_ICON_ATTRIBUTES);
    icon.appendChild(svgElement("circle", { cx: "12", cy: "12", r: "9" }));
    icon.appendChild(svgElement("path", { d: "m15.5 8.5-2 5-5 2 2-5 5-2Z" }));
    return icon;
}

/** A decorative upload arrow for the PNG Info drop zone; the zone that holds it carries the accessible name. */
export function createUploadIcon(size = 28) {
    const icon = iconRoot(size, { "aria-hidden": "true", focusable: "false", "stroke-width": "1.6" });
    icon.appendChild(svgElement("path", { d: "M12 16V4M7 9l5-5 5 5M5 20h14" }));
    return icon;
}

/** A decorative package outline for the empty and loading states of the pack list; the text beside it carries the meaning. */
export function createPackageIcon(size = 28) {
    const icon = iconRoot(size, { "aria-hidden": "true", focusable: "false", "stroke-width": "1.6" });
    icon.appendChild(svgElement("path", { d: "M21 8 12 3 3 8v8l9 5 9-5V8ZM3 8l9 5 9-5M12 13v8" }));
    return icon;
}

const BANNER_ICON_ATTRIBUTES = { "aria-hidden": "true", focusable: "false", "stroke-width": "1.8" };

/** Decorative 16 px severity icons for banners and error boxes; the message beside one carries the meaning. */
export function createAlertIcon(size = 16) {
    const icon = iconRoot(size, BANNER_ICON_ATTRIBUTES);
    icon.appendChild(svgElement("circle", { cx: "12", cy: "12", r: "9" }));
    icon.appendChild(svgElement("path", { d: "M12 8v5M12 16h.01" }));
    return icon;
}

export function createCheckCircleIcon(size = 16) {
    const icon = iconRoot(size, BANNER_ICON_ATTRIBUTES);
    icon.appendChild(svgElement("circle", { cx: "12", cy: "12", r: "9" }));
    icon.appendChild(svgElement("path", { d: "m8.5 12.5 2.5 2.5 4.5-5" }));
    return icon;
}

export function createInfoIcon(size = 16) {
    const icon = iconRoot(size, BANNER_ICON_ATTRIBUTES);
    icon.appendChild(svgElement("circle", { cx: "12", cy: "12", r: "9" }));
    icon.appendChild(svgElement("path", { d: "M12 11v5M12 8h.01" }));
    return icon;
}

/** A decorative clockwise arrow for refresh buttons; the button that holds it carries the label. */
export function createRefreshIcon(size = 14) {
    const icon = iconRoot(size, { "aria-hidden": "true", focusable: "false" });
    icon.appendChild(svgElement("path", { d: "M20 11a8 8 0 1 0-2.3 5.7" }));
    icon.appendChild(svgElement("path", { d: "M20 4v7h-7" }));
    return icon;
}

/** Keep the chevron drawing and the header's aria-expanded in step; never set one without the other. */
export function setDisclosureState(header, toggle, expanded) {
    const path = toggle.querySelector("path");
    if (path) path.setAttribute("d", expanded ? CHEVRON_DOWN : CHEVRON_RIGHT);
    header.setAttribute("aria-expanded", expanded ? "true" : "false");
}
