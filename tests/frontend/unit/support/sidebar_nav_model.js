// Navigation key token table, held here as the reference values (never read back from the style sheets).
// Names follow the existing face and shadow tokens: --openclaw-nav-*.

const stops3 = (a, b, c) => `linear-gradient(${a} 0%, ${b} 55%, ${c} 100%)`;
const stops2 = (a, b) => `linear-gradient(${a} 0%, ${b} 100%)`;

export const NAV_TOKEN_NAMES = [
    "nav-track",
    "nav-track-shadow",
    "nav-face",
    "nav-shadow",
    "nav-face-hover",
    "nav-face-pressed",
    "nav-shadow-pressed",
    "nav-face-selected",
    "nav-shadow-selected",
];

export const NAV_TOKENS = {
    dark: {
        "nav-track": "#0a0b0d",
        "nav-track-shadow": "inset 0 2px 5px rgba(0,0,0,.85), inset 0 0 0 1px rgba(0,0,0,.6), 0 1px 0 rgba(255,255,255,.08)",
        "nav-face": stops3("#3a3c43", "#2b2c31", "#232428"),
        "nav-shadow": "inset 0 1px 0 rgba(255,255,255,.18), inset 0 -2px 0 rgba(0,0,0,.35), 0 0 0 1px rgba(0,0,0,.6), 0 2px 3px rgba(0,0,0,.55), 0 4px 8px rgba(0,0,0,.25)",
        "nav-face-hover": stops3("#45474f", "#34363c", "#2b2c31"),
        "nav-face-pressed": stops2("#1f2023", "#27282c"),
        "nav-shadow-pressed": "inset 0 2px 5px rgba(0,0,0,.7), 0 0 0 1px rgba(0,0,0,.6)",
        "nav-face-selected": stops3("#52545d", "#43454c", "#3a3c43"),
        "nav-shadow-selected": "inset 0 0 0 1.5px var(--openclaw-accent-ink), inset 0 1px 0 rgba(255,255,255,.3), inset 0 -2px 0 rgba(0,0,0,.3), 0 0 0 1px rgba(0,0,0,.65), 0 3px 6px rgba(0,0,0,.6), 0 6px 12px rgba(0,0,0,.3)",
    },
    light: {
        "nav-track": "#d4d6dd",
        "nav-track-shadow": "inset 0 2px 4px rgba(0,0,0,.22), inset 0 0 0 1px rgba(0,0,0,.06), 0 1px 0 #fff",
        "nav-face": stops3("#ffffff", "#f3f4f7", "#e6e8ed"),
        "nav-shadow": "inset 0 1px 0 #fff, inset 0 -2px 0 rgba(0,0,0,.06), 0 0 0 1px rgba(0,0,0,.16), 0 2px 3px rgba(0,0,0,.14), 0 4px 8px rgba(0,0,0,.06)",
        "nav-face-hover": stops3("#ffffff", "#f6f7f9", "#eceef2"),
        "nav-face-pressed": stops2("#e6e8ed", "#eceef2"),
        "nav-shadow-pressed": "inset 0 2px 4px rgba(0,0,0,.16), 0 0 0 1px rgba(0,0,0,.16)",
        "nav-face-selected": stops2("#ffffff", "#f1f2f5"),
        "nav-shadow-selected": "inset 0 0 0 1.5px var(--openclaw-accent-ink), inset 0 1px 0 #fff, 0 0 0 1px rgba(0,0,0,.18), 0 3px 6px rgba(0,0,0,.2), 0 6px 12px rgba(0,0,0,.08)",
    },
};

// Worst-stop contrast floors, computed with the WCAG formula over every stop of the face.
export const NAV_CONTRAST = {
    secondaryOnKeyFace: { dark: 6.4, light: 6.8 },
    primaryOnSelectedFace: { dark: 6.9, light: 6.9 },
    selectedRing: 3,
};

export function normalizeValue(text) {
    return String(text).replace(/\s+/g, " ").replace(/\s*,\s*/g, ", ").trim().toLowerCase();
}

export function gradientStops(value) {
    return [...String(value).matchAll(/#[0-9a-f]{6}/gi)].map((match) => match[0]);
}
