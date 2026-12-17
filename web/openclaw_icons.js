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

/** Keep the chevron drawing and the header's aria-expanded in step; never set one without the other. */
export function setDisclosureState(header, toggle, expanded) {
    const path = toggle.querySelector("path");
    if (path) path.setAttribute("d", expanded ? CHEVRON_DOWN : CHEVRON_RIGHT);
    header.setAttribute("aria-expanded", expanded ? "true" : "false");
}
