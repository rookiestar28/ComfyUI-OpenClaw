import { describe, expect, it } from "vitest";

import { balancedColumns, keyMinWidth, maxColumns } from "../../../web/openclaw_tab_grid.js";

// Column arithmetic of the navigation track. A key must always show its icon and its whole label, so the column
// count comes from the measured width of the widest key, never from a fixed number:
//   key width K   = side padding + icon + gap + label + side padding (8 + 16 + 6 + label + 8)
//   most columns  = the most keys of width K, with the gaps between them, that fit the track (capped at 6)
//   used columns  = spread the keys over the fewest rows that the most columns allow, then use the fewest columns
//                   that keep that row count, so the rows are as even as possible.
// The functions are pure; the browser supplies the measured widths.

describe("navigation track grid: key width", () => {
    it("adds the paddings, the icon and the gap to the label width", () => {
        expect(keyMinWidth(84)).toBe(122);
        expect(keyMinWidth(87)).toBe(125);
        expect(keyMinWidth(0)).toBe(38);
    });

    it("accepts the layout constants as options", () => {
        expect(keyMinWidth(80, { sidePadding: 10, iconSize: 18, iconGap: 4 })).toBe(10 + 18 + 4 + 80 + 10);
    });

    it("rejects a label width that is not a finite non-negative number", () => {
        for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY, "84", null, undefined]) {
            expect(() => keyMinWidth(bad)).toThrow(TypeError);
        }
    });
});

describe("navigation track grid: most columns that fit", () => {
    // Track inner width = sidebar width minus 2 x (capsule inset 8 + padding 8 + track padding 4) = width - 40.
    const innerOf = (sidebarWidth) => sidebarWidth - 40;

    it("follows the expected layouts at a key width of 125 px", () => {
        const table = [[312, 2], [373, 2], [400, 2], [501, 3], [560, 4], [600, 4], [760, 5], [800, 5]];
        for (const [width, columns] of table) {
            expect(maxColumns({ trackInnerWidth: innerOf(width), keyWidth: 125 })).toBe(columns);
        }
    });

    it("reaches six columns once six whole keys and five gaps fit", () => {
        expect(maxColumns({ trackInnerWidth: 6 * 122 + 5 * 4, keyWidth: 122 })).toBe(6);
        expect(maxColumns({ trackInnerWidth: 6 * 122 + 5 * 4 - 1, keyWidth: 122 })).toBe(5);
    });

    it("never exceeds the cap", () => {
        expect(maxColumns({ trackInnerWidth: 5000, keyWidth: 100 })).toBe(6);
        expect(maxColumns({ trackInnerWidth: 5000, keyWidth: 100, cap: 4 })).toBe(4);
    });

    it("answers 1 when not even one key fits, the last-resort case the record must report", () => {
        expect(maxColumns({ trackInnerWidth: 100, keyWidth: 125 })).toBe(1);
        expect(maxColumns({ trackInnerWidth: 0, keyWidth: 125 })).toBe(1);
    });

    it("rejects widths that are not finite positive numbers", () => {
        expect(() => maxColumns({ trackInnerWidth: 500, keyWidth: 0 })).toThrow(TypeError);
        expect(() => maxColumns({ trackInnerWidth: Number.NaN, keyWidth: 120 })).toThrow(TypeError);
        expect(() => maxColumns({ trackInnerWidth: 500, keyWidth: "120" })).toThrow(TypeError);
    });
});

describe("navigation track grid: balanced columns", () => {
    it("matches the layouts for 12 keys: 6 x 2, 4 x 3, 3 x 4, 2 x 6", () => {
        expect(balancedColumns(12, 6)).toBe(6);
        expect(balancedColumns(12, 5)).toBe(4);
        expect(balancedColumns(12, 4)).toBe(4);
        expect(balancedColumns(12, 3)).toBe(3);
        expect(balancedColumns(12, 2)).toBe(2);
        expect(balancedColumns(12, 1)).toBe(1);
    });

    it("keeps the rows even for 11 and 10 registered keys", () => {
        expect(balancedColumns(11, 6)).toBe(6);
        expect(balancedColumns(11, 5)).toBe(4);
        expect(balancedColumns(11, 4)).toBe(4);
        expect(balancedColumns(10, 6)).toBe(5);
        expect(balancedColumns(10, 4)).toBe(4);
        expect(balancedColumns(10, 3)).toBe(3);
    });

    it("never uses more columns than allowed or than there are keys, and always at least one", () => {
        for (let count = 1; count <= 14; count += 1) {
            for (let most = 1; most <= 8; most += 1) {
                const columns = balancedColumns(count, most);
                expect(columns).toBeGreaterThanOrEqual(1);
                expect(columns).toBeLessThanOrEqual(most);
                expect(columns).toBeLessThanOrEqual(count);
            }
        }
    });

    it("uses the fewest rows the allowed columns permit", () => {
        for (let count = 1; count <= 14; count += 1) {
            for (let most = 1; most <= 8; most += 1) {
                const columns = balancedColumns(count, most);
                expect(Math.ceil(count / columns)).toBe(Math.ceil(count / Math.min(most, count)));
            }
        }
    });

    it("answers one column for no keys and rejects bad input", () => {
        expect(balancedColumns(0, 4)).toBe(1);
        expect(() => balancedColumns(-1, 4)).toThrow(TypeError);
        expect(() => balancedColumns(12, 0)).toThrow(TypeError);
        expect(() => balancedColumns(1.5, 4)).toThrow(TypeError);
        expect(() => balancedColumns(12, Number.NaN)).toThrow(TypeError);
    });
});
