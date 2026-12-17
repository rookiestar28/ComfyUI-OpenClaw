// Colour model of the sidebar token table: the expected token values of both themes, the named table of
// actual placements of tinted text, and the derived values (the text-field edge and the on-tint inks) that the
// contrast test computes instead of trusting. Pure functions; no DOM.

export function parseColor(text) {
    const t = String(text).trim().toLowerCase();
    let m = t.match(/^#([0-9a-f]{3,8})$/);
    if (m) {
        let hex = m[1];
        if (hex.length === 3 || hex.length === 4) hex = [...hex].map((c) => c + c).join("");
        if (hex.length !== 6 && hex.length !== 8) return null;
        return {
            r: Number.parseInt(hex.slice(0, 2), 16),
            g: Number.parseInt(hex.slice(2, 4), 16),
            b: Number.parseInt(hex.slice(4, 6), 16),
            a: hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1,
        };
    }
    m = t.match(/^rgba?\(([^)]*)\)$/);
    if (m) {
        const parts = m[1].split(/[\s,/]+/).filter(Boolean);
        if (parts.length < 3) return null;
        const channels = parts.slice(0, 3).map(Number);
        if (channels.some(Number.isNaN)) return null;
        let a = 1;
        if (parts[3] !== undefined) {
            a = parts[3].endsWith("%") ? Number.parseFloat(parts[3]) / 100 : Number.parseFloat(parts[3]);
            if (Number.isNaN(a)) return null;
        }
        return { r: channels[0], g: channels[1], b: channels[2], a };
    }
    return null;
}

export function withAlpha(color, a) {
    return { ...color, a };
}

// Source-over compositing of `top` on `bottom`.
export function composite(top, bottom) {
    const a = top.a + bottom.a * (1 - top.a);
    if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
    const mix = (t, b) => (t * top.a + b * bottom.a * (1 - top.a)) / a;
    return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a };
}

function linear(channel) {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function luminance(color) {
    return 0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b);
}

export function contrast(a, b) {
    const la = luminance(a);
    const lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// color-mix(in srgb, <color> P%, black): linear scaling toward black, rounded to 8-bit as the browser paints it.
export function toward(color, percent, target = { r: 0, g: 0, b: 0, a: 1 }) {
    const p = percent / 100;
    const mix = (c, t) => Math.round(c * p + t * (1 - p));
    return { r: mix(color.r, target.r), g: mix(color.g, target.g), b: mix(color.b, target.b), a: 1 };
}

// Whether two declared values are the same: colours by channels and alpha, anything else by its text without spaces.
export function sameValue(actual, expected) {
    const a = parseColor(actual ?? "");
    const e = parseColor(expected);
    if (a && e) {
        return a.r === e.r && a.g === e.g && a.b === e.b && Math.abs(a.a - e.a) < 0.0005;
    }
    const strip = (v) => String(v ?? "").toLowerCase().replace(/\s+/g, "");
    return strip(actual) === strip(expected);
}

const hex = (value) => parseColor(value);

export const SURFACES = {
    dark: {
        well: hex("#101114"),
        canvas: hex("#17181b"),
        "surface-1": hex("#1f2024"),
        "surface-2": hex("#25262a"),
        "surface-3": hex("#2b2c31"),
        control: hex("#2a2b30"),
    },
    light: {
        well: hex("#ffffff"),
        canvas: hex("#f5f5f7"),
        "surface-1": hex("#ffffff"),
        "surface-2": hex("#f5f5f7"),
        "surface-3": hex("#e6e7ec"),
        control: hex("#ececf0"),
    },
};

export const TEXT = {
    dark: { "text-1": hex("#f5f5f7"), "text-2": hex("#c3c6cf"), "text-3": hex("#9a9ea9") },
    light: { "text-1": hex("#1d1d1f"), "text-2": hex("#4a4d55"), "text-3": hex("#555962") },
};

export const TONES = {
    dark: { ok: hex("#3ecf8e"), info: hex("#58b0f0"), warn: hex("#e8b13a"), error: hex("#ff6961") },
    light: { ok: hex("#177a4e"), info: hex("#1668a8"), warn: hex("#8a6100"), error: hex("#c62828") },
};

export const TONE_NAMES = ["ok", "info", "warn", "error"];

// Glass drawn over the canvas (title bar): board 01 line 107 and board 02 line 86.
// The dark opacity is the lowest 0.01 step from the board's 0.80 at which every pair on glass clears its threshold with the
// 0.05 margin (sidebar_glass_tokens.test.js computes it): 0.82. Light stays at the board's 0.80.
export const GLASS = { dark: hex("rgba(34,35,40,.82)"), light: hex("rgba(250,250,252,.8)") };

// Tint strengths in percent.
export const TINT = {
    dark: { chip: 14, banner: 12, ring: 28, neutral: 7 },
    light: { chip: 12, banner: 12, ring: 28, neutral: 7 },
};

// Dark chip text is the chip text colour board 01 draws (Main:68-74): the tone, and #ff8a84 for error.
export const DARK_ON_TINT = { ok: "var(--openclaw-tone-ok)", info: "var(--openclaw-tone-info)", warn: "var(--openclaw-tone-warn)", error: "#ff8a84" };

export function darkInk(tone) {
    return tone === "error" ? hex("#ff8a84") : TONES.dark[tone];
}

// Named table of ACTUAL placements of tinted text: each tinted element with the surface it really sits on, taken
// from a census of the tinted elements in the product DOM and from the design boards.
// A surface is listed only when an element sits on it; no tinted element sits on surface-3 or the control colour.
// Extend this table from the census, never to make a pair pass.
export const TINT_PLACEMENTS = [
    { element: "mode badge in the title bar", surface: "glass-over-canvas", kind: "chip" },
    { element: "PNG Info source badge in the preview card header", surface: "surface-1", kind: "chip" },
    { element: "approval badge, library type chip or installed chip on a list row", surface: "surface-2", kind: "chip" },
    { element: "status banner under the title bar", surface: "canvas", kind: "banner" },
];

export const NEUTRAL_PLACEMENTS = [
    { element: "unknown-source badge in the PNG Info preview card header", surface: "surface-1" },
    { element: "expired badge, library category chip or catalog chip on a list row", surface: "surface-2" },
];

// Plain tone text (a tone token used as text colour, not on a tint) sits on these surfaces: the well, cards (surface-1),
// the canvas, list rows and notes (surface-2) and the control colour. It never sits on surface-3 (the active tab and the
// toast face carry text-1 only); the census guard in sidebar_contrast.test.js fails if a rule puts a plain tone colour
// over surface-3. Extend this list from the census, never to make a pair pass.
export const TONE_TEXT_SURFACES = ["well", "surface-1", "canvas", "surface-2", "control"];

// Gradient stops of the button faces (top, bottom) for every state, per theme. Text on a face is checked against the
// worse of its two stops.
export const FACE_STOPS = {
    dark: {
        neutral: [["#3c3e45", "#2c2d32"], ["#474950", "#35373d"], ["#25262a", "#2c2d32"]],
        primary: [["#2c6ceb", "#1b52c9"], ["#2f6fed", "#1f58d0"], ["#1848b5", "#1d55cc"]],
        danger: [["#5c2f31", "#45262a"], ["#6a3538", "#4f2b2f"], ["#3b2023", "#45262a"]],
    },
    light: {
        neutral: [["#ffffff", "#eceef2"], ["#ffffff", "#e4e6eb"], ["#e2e4e9", "#eceef2"]],
        primary: [["#2c6ceb", "#1b52c9"], ["#2f6fed", "#1f58d0"], ["#1848b5", "#1d55cc"]],
        danger: [["#fff6f5", "#fbe3e1"], ["#ffeeed", "#f8d6d3"], ["#f6d2cf", "#fbe3e1"]],
    },
};

// Surfaces a text input or text area sits on, plus the field's own fill (the well).
export const FIELD_SURFACES = ["canvas", "surface-1", "surface-2", "well"];

export function surfaceColor(theme, key) {
    if (key === "glass-over-canvas") return composite(GLASS[theme], SURFACES[theme].canvas);
    return SURFACES[theme][key];
}

export function tintOver(theme, tone, placement) {
    const percent = placement.kind === "banner" ? TINT[theme].banner : TINT[theme].chip;
    return composite(withAlpha(TONES[theme][tone], percent / 100), surfaceColor(theme, placement.surface));
}

export function inkFor(theme, tone, lightPercent) {
    return theme === "dark" ? darkInk(tone) : toward(TONES.light[tone], lightPercent);
}

export function neutralBackground(theme, placement) {
    const base = surfaceColor(theme, placement.surface);
    return composite(withAlpha(TEXT[theme]["text-1"], TINT[theme].neutral / 100), base);
}

// The largest P (percent of the tone kept when darkening toward black) at which every light placement of the tone
// passes 4.5:1. 0 means no P passes.
export function lightInkPercent(tone) {
    for (let p = 100; p >= 1; p -= 1) {
        const ink = toward(TONES.light[tone], p);
        if (TINT_PLACEMENTS.every((placement) => contrast(ink, tintOver("light", tone, placement)) >= 4.5)) return p;
    }
    return 0;
}

// The smallest alpha (whole percent) of the text-field ring that reaches 3:1 over every surface the field sits on.
export function fieldEdgePercent(theme) {
    const base = theme === "dark" ? { r: 255, g: 255, b: 255, a: 1 } : { r: 0, g: 0, b: 0, a: 1 };
    for (let p = 1; p <= 100; p += 1) {
        const ok = FIELD_SURFACES.every((key) => {
            const surface = SURFACES[theme][key];
            return contrast(composite(withAlpha(base, p / 100), surface), surface) >= 3;
        });
        if (ok) return p;
    }
    return 0;
}

export function fieldEdgeValue(theme) {
    const p = fieldEdgePercent(theme) / 100;
    return theme === "dark" ? `rgba(255,255,255,${p})` : `rgba(0,0,0,${p})`;
}

// The expected value of every token in a theme block.
export function expectedTokens(theme) {
    const s = SURFACES[theme];
    const toHex = (c) => `#${[c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    const tokens = {
        well: toHex(s.well),
        canvas: toHex(s.canvas),
        "surface-1": toHex(s["surface-1"]),
        "surface-2": toHex(s["surface-2"]),
        "surface-3": toHex(s["surface-3"]),
        control: toHex(s.control),
        "text-1": toHex(TEXT[theme]["text-1"]),
        "text-2": toHex(TEXT[theme]["text-2"]),
        "text-3": toHex(TEXT[theme]["text-3"]),
        "text-disabled": theme === "dark" ? "#6f737d" : "#a0a3ab",
        accent: "#2468e8",
        "accent-text": "#ffffff",
        "accent-ink": theme === "dark" ? "#6ea8ff" : "#1a56c4",
        "accent-ink-raised": theme === "dark" ? "#8dbcff" : "#1a56c4",
        "danger-ink": theme === "dark" ? "#ffa39e" : "#b3211f",
        "tone-ok": toHex(TONES[theme].ok),
        "tone-info": toHex(TONES[theme].info),
        "tone-warn": toHex(TONES[theme].warn),
        "tone-error": toHex(TONES[theme].error),
        line: theme === "dark" ? "rgba(255,255,255,.06)" : "rgba(0,0,0,.06)",
        "line-strong": theme === "dark" ? "rgba(255,255,255,.1)" : "rgba(0,0,0,.16)",
        "field-edge": fieldEdgeValue(theme),
        scrim: theme === "dark" ? "rgba(0,0,0,.5)" : "rgba(0,0,0,.35)",
        tint: `${TINT[theme].chip}%`,
        "tint-banner": `${TINT[theme].banner}%`,
        "tint-ring": `${TINT[theme].ring}%`,
        "tint-neutral": `${TINT[theme].neutral}%`,
    };
    for (const tone of TONE_NAMES) {
        tokens[`tone-${tone}-on-tint`] = theme === "dark"
            ? DARK_ON_TINT[tone]
            : `color-mix(in srgb, var(--openclaw-tone-${tone}) ${lightInkPercent(tone)}%, black)`;
    }
    return tokens;
}

// Tokens that the light block may leave to the dark block because the specification gives them the same value.
export const SAME_IN_BOTH_THEMES = ["accent", "accent-text"];

export const REVISION_7_TOKENS = [
    "line",
    "line-strong",
    "field-edge",
    "scrim",
    "tint",
    "tint-banner",
    "tint-ring",
    "tint-neutral",
    "tone-ok-on-tint",
    "tone-info-on-tint",
    "tone-warn-on-tint",
    "tone-error-on-tint",
];
