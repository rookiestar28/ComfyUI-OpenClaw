// Pure helpers for the Explorer Snapshots view: no DOM and no network, so they are tested on their own.

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Reads the snapshot records out of the answer of `GET /checkpoints`.
 *
 * CRITICAL: the answer is `{ ok, checkpoints: [meta, ...] }` (newest first, as the server sorts it) and the list is read
 * from that one key only. Falling back to the body itself, or to another key, would turn a changed or malformed answer
 * into a list that looks right but is wrong; a body without the array is an empty list. Entries that are not records
 * are dropped, and the order is kept (the client never sorts).
 * @param {unknown} body the parsed response body
 * @returns {object[]} a new array of the record entries
 */
export function readSnapshotList(body) {
    const list = body?.checkpoints;
    return Array.isArray(list) ? list.filter(isRecord) : [];
}

/**
 * The text of a snapshot's time: the browser's own local format of `timestamp` (epoch seconds, the server sends a float).
 * Anything that does not give a valid date, including a finite number beyond the date range, gives "" so that the view
 * draws no time element instead of "Invalid Date".
 * @param {unknown} timestamp
 * @returns {string}
 */
export function formatSnapshotTime(timestamp) {
    if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) return "";
    const date = new Date(timestamp * 1000);
    return Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
}
