// Column arithmetic of the navigation track (pure; the browser supplies the measured widths).
//
// Invariant: a navigation key shows its icon and its whole label at every sidebar width, so the column count is
// derived from the measured width of the widest key and never from a fixed number. A caller that hard-codes a
// column count brings back labels cut by an ellipsis in narrow native panels.

const DEFAULT_SIDE_PADDING = 8;
const DEFAULT_ICON_SIZE = 16;
const DEFAULT_ICON_GAP = 6;
const DEFAULT_TRACK_GAP = 4;
const DEFAULT_COLUMN_CAP = 6;

function assertFiniteNumber(value, name, { minimum = Number.NEGATIVE_INFINITY, exclusive = false } = {}) {
    const ok = typeof value === "number" && Number.isFinite(value) && (exclusive ? value > minimum : value >= minimum);
    if (!ok) throw new TypeError(`${name} must be a finite number${minimum > Number.NEGATIVE_INFINITY ? ` ${exclusive ? ">" : ">="} ${minimum}` : ""}`);
    return value;
}

function assertInteger(value, name, minimum) {
    if (typeof value !== "number" || !Number.isInteger(value) || value < minimum) {
        throw new TypeError(`${name} must be an integer >= ${minimum}`);
    }
    return value;
}

/** Width of one key: side padding, icon, gap, label, side padding. */
export function keyMinWidth(labelWidth, { sidePadding = DEFAULT_SIDE_PADDING, iconSize = DEFAULT_ICON_SIZE, iconGap = DEFAULT_ICON_GAP } = {}) {
    assertFiniteNumber(labelWidth, "labelWidth", { minimum: 0 });
    return sidePadding + iconSize + iconGap + labelWidth + sidePadding;
}

/**
 * The most columns of width `keyWidth`, with `gap` between them, that fit the track's inner width, between 1 and `cap`.
 * It answers 1 when not even one key fits; the label may then be cut as a last resort and the record reports it.
 */
export function maxColumns({ trackInnerWidth, keyWidth, gap = DEFAULT_TRACK_GAP, cap = DEFAULT_COLUMN_CAP }) {
    assertFiniteNumber(trackInnerWidth, "trackInnerWidth");
    assertFiniteNumber(keyWidth, "keyWidth", { minimum: 0, exclusive: true });
    assertFiniteNumber(gap, "gap", { minimum: 0 });
    assertInteger(cap, "cap", 1);
    const fitting = Math.floor((trackInnerWidth + gap) / (keyWidth + gap));
    return Math.min(cap, Math.max(1, fitting));
}

/**
 * Columns to use for `count` keys when at most `most` fit: the fewest rows that `most` allows, then the fewest columns
 * that keep that row count, so the rows are as even as possible (12 keys: 6 x 2, 4 x 3, 3 x 4, 2 x 6).
 */
export function balancedColumns(count, most) {
    assertInteger(count, "count", 0);
    assertInteger(most, "most", 1);
    if (count === 0) return 1;
    const rows = Math.ceil(count / Math.min(most, count));
    return Math.ceil(count / rows);
}
