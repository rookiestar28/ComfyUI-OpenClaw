export function normalizeLibraryCategory(category) {
    if (!category || category === "all") return null;
    return category;
}

function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * The list a Library category shows, read from the parsed answer the fetch wrapper hands over in `data`.
 *
 * CRITICAL: the two routes answer in different shapes: GET /packs answers `{ ok, packs: [...] }`, GET /presets answers a bare
 * array. The shape is chosen by the category, here and nowhere else. Do not read one shape and fall back to the other: the
 * `{ ok, packs }` object would then be taken for the list itself and the Packs filter would show nothing. An answer of the wrong
 * shape is an empty list, and an entry that is not an object is dropped so the item renderers cannot throw.
 */
export function readLibraryItems(category, body) {
    const list = category === "packs" ? body?.packs : body;
    return Array.isArray(list) ? list.filter(isRecord) : [];
}

export function filterLibraryItems(items = [], term = "") {
    const normalizedTerm = String(term || "").trim().toLowerCase();
    if (!normalizedTerm) {
        return Array.isArray(items) ? [...items] : [];
    }
    return (Array.isArray(items) ? items : []).filter((item) =>
        String(item?.name || "").toLowerCase().includes(normalizedTerm)
    );
}

export function getLibraryApplyTarget(preset = {}, explicitTarget = null) {
    if (explicitTarget) return explicitTarget;
    if (preset?.category === "prompt") return "planner";
    if (preset?.category === "params") return "variants";
    return null;
}
