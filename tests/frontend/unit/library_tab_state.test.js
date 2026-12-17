import { describe, expect, it } from "vitest";
import {
    normalizeLibraryCategory,
    filterLibraryItems,
    getLibraryApplyTarget,
    readLibraryItems,
} from "../../../web/tabs/library_tab_state.js";

describe("library_tab_state", () => {
    it("normalizes all-like categories to null", () => {
        expect(normalizeLibraryCategory(null)).toBeNull();
        expect(normalizeLibraryCategory("all")).toBeNull();
        expect(normalizeLibraryCategory("packs")).toBe("packs");
    });

    it("filters items by case-insensitive name matches", () => {
        const items = [
            { name: "Portrait Prompt" },
            { name: "Landscape Params" },
            { name: "Workflow Pack" },
        ];

        expect(filterLibraryItems(items, "prompt")).toEqual([{ name: "Portrait Prompt" }]);
        expect(filterLibraryItems(items, "PaR")).toEqual([{ name: "Landscape Params" }]);
        expect(filterLibraryItems(items, "")).toEqual(items);
    });

    it("resolves apply targets from explicit target or category", () => {
        expect(getLibraryApplyTarget({ category: "prompt" })).toBe("planner");
        expect(getLibraryApplyTarget({ category: "params" })).toBe("variants");
        expect(getLibraryApplyTarget({ category: "general" }, "refiner")).toBe("refiner");
        expect(getLibraryApplyTarget({ category: "general" })).toBeNull();
    });
});

describe("readLibraryItems", () => {
    const packA = { name: "anime-styles", version: "1.2.0" };
    const packB = { name: "sdxl-portrait-flow", version: "0.4.1" };

    it("reads the packs answer, an object with a packs array, in the server's order", () => {
        expect(readLibraryItems("packs", { ok: true, packs: [packA, packB] })).toEqual([packA, packB]);
        expect(readLibraryItems("packs", { packs: [packB, packA] })).toEqual([packB, packA]);
        expect(readLibraryItems("packs", { ok: true, packs: [] })).toEqual([]);
    });

    it.each([
        ["null", null],
        ["undefined", undefined],
        ["a string", "Not JSON"],
        ["a number", 3],
        ["an empty object", {}],
        ["a null packs value", { packs: null }],
        ["an object packs value", { packs: {} }],
        ["a string packs value", { packs: "x" }],
        ["a bare array", [packA]],
    ])("gives nothing for a packs answer that is %s", (_label, body) => {
        expect(readLibraryItems("packs", body)).toEqual([]);
    });

    it("reads the presets answer, a bare array, for every other category", () => {
        for (const category of ["prompt", "params", "general", null]) {
            expect(readLibraryItems(category, [packA, packB])).toEqual([packA, packB]);
            expect(readLibraryItems(category, [])).toEqual([]);
        }
    });

    it.each([
        ["an object with a packs array", { ok: true, packs: [packA] }],
        ["an empty object", {}],
        ["null", null],
        ["undefined", undefined],
        ["a string", "[]"],
    ])("gives nothing for a presets answer that is %s, with no fallback to the packs contract", (_label, body) => {
        for (const category of ["prompt", "params", "general", null]) {
            expect(readLibraryItems(category, body)).toEqual([]);
        }
    });

    it("drops entries that are not objects and keeps the others in order", () => {
        const mixed = [null, packA, 7, "text", undefined, [packB], true, packB];
        expect(readLibraryItems("packs", { packs: mixed })).toEqual([packA, packB]);
        expect(readLibraryItems("prompt", mixed)).toEqual([packA, packB]);
    });

    it("returns a new array and does not change the answer", () => {
        const packs = [packA, null];
        const body = { packs };
        const result = readLibraryItems("packs", body);
        expect(result).not.toBe(packs);
        expect(packs).toEqual([packA, null]);
        expect(body).toEqual({ packs: [packA, null] });
    });
});
