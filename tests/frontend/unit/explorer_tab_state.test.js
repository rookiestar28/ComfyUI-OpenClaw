import { describe, expect, it } from "vitest";

import { formatSnapshotTime, readSnapshotList } from "../../../web/tabs/explorer_tab_state.js";

// The pure helpers of the Explorer Snapshots view. `GET /checkpoints` answers `{ ok, checkpoints: [meta, ...] }`;
// the reader looks in that one place and nowhere else, and keeps the order the server sent.

const A = { id: "ck-a", name: "First", timestamp: 1765989667.25 };
const B = { id: "ck-b", name: "Second", timestamp: 1765905164 };

describe("readSnapshotList", () => {
    it("returns the records of the checkpoints array in the order they came", () => {
        expect(readSnapshotList({ ok: true, checkpoints: [A, B] })).toEqual([A, B]);
        expect(readSnapshotList({ ok: true, checkpoints: [B, A] })).toEqual([B, A]);
    });

    it("does not sort", () => {
        const older = { id: "x", timestamp: 1 };
        const newer = { id: "y", timestamp: 2 };
        expect(readSnapshotList({ checkpoints: [older, newer] }).map((entry) => entry.id)).toEqual(["x", "y"]);
    });

    it("returns a new array and leaves the body untouched", () => {
        const body = { ok: true, checkpoints: [A, null, B] };
        const copy = JSON.stringify(body);
        const list = readSnapshotList(body);
        expect(list).not.toBe(body.checkpoints);
        expect(JSON.stringify(body)).toBe(copy);
        expect(body.checkpoints).toHaveLength(3);
    });

    it("drops entries that are not records (null, undefined, numbers, strings, booleans, arrays)", () => {
        expect(readSnapshotList({ checkpoints: [null, undefined, 0, 7, "text", "", true, false, ["x"], [], A, B] })).toEqual([A, B]);
    });

    it("keeps an empty record, which the view then draws as Untitled Snapshot", () => {
        expect(readSnapshotList({ checkpoints: [{}] })).toEqual([{}]);
    });

    it.each([
        ["undefined", undefined],
        ["null", null],
        ["a text body", "not json"],
        ["a number", 5],
        ["a bare array", [A, B]],
        ["an empty array", []],
        ["an empty object", {}],
        ["checkpoints null", { checkpoints: null }],
        ["checkpoints an object", { checkpoints: { 0: A, length: 1 } }],
        ["checkpoints a string", { checkpoints: "x" }],
        ["checkpoints a number", { checkpoints: 3 }],
        ["checkpoints missing, other keys present", { ok: true, items: [A], data: [A], packs: [A], snapshots: [A] }],
    ])("returns an empty list for %s", (_label, body) => {
        expect(readSnapshotList(body)).toEqual([]);
    });
});

describe("formatSnapshotTime", () => {
    const local = (seconds) => new Date(seconds * 1000).toLocaleString();

    it.each([
        ["a whole number of seconds", 1765831267],
        ["a fractional timestamp (the server sends time.time())", 1765989667.25],
        ["zero (the epoch)", 0],
        ["a negative timestamp", -86400],
    ])("gives the browser's own local format for %s", (_label, seconds) => {
        const text = formatSnapshotTime(seconds);
        expect(text).toBe(local(seconds));
        expect(text).not.toBe("");
        expect(text).not.toContain("Invalid");
    });

    it.each([
        ["NaN", NaN],
        ["Infinity", Infinity],
        ["-Infinity", -Infinity],
        ["a finite number beyond the date range", 1e20],
        ["a negative number beyond the date range", -1e20],
        ["a numeric string", "1765831267"],
        ["a word", "x"],
        ["an empty string", ""],
        ["undefined", undefined],
        ["null", null],
        ["a boolean", true],
        ["an object", {}],
        ["an array", [1765831267]],
        ["a Date", new Date(1765831267000)],
    ])("gives an empty text for %s", (_label, value) => {
        expect(formatSnapshotTime(value)).toBe("");
    });
});
