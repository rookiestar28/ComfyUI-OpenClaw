const path = require("path");
const { test, expect } = require("@playwright/test");

// The component sheet is a static page that renders every shared component in both themes, side by side, from
// the shipped stylesheets. It is the review surface for the theme tokens and the shared component rules.

const SHEET_PATH = "/tests/frontend/component-sheet.html";
const THEMES = ["dark", "light"];

async function openSheet(page, baseURL) {
    await page.goto(new URL(SHEET_PATH, baseURL).toString());
    await page.waitForFunction(() => window.__OPENCLAW_SHEET_READY__ === true);
}

function pane(page, theme) {
    return page.locator(`#pane-${theme}`);
}

test.describe("component sheet", () => {
    test("shared control sizes hold in both themes", async ({ page, baseURL }) => {
        await openSheet(page, baseURL);
        for (const theme of THEMES) {
            const scope = pane(page, theme);
            const buttons = scope.locator('[data-group="buttons"]');
            expect((await buttons.locator(".openclaw-btn").first().boundingBox()).height).toBe(32);
            expect((await buttons.locator(".openclaw-btn-sm").boundingBox()).height).toBe(28);
            const icon = await buttons.locator(".openclaw-btn-icon").boundingBox();
            expect([icon.width, icon.height]).toEqual([32, 32]);
            const help = await buttons.locator(".openclaw-help-btn").boundingBox();
            expect([help.width, help.height]).toEqual([20, 20]);
        }
    });

    test("the two themes resolve different surfaces and field edges", async ({ page, baseURL }) => {
        await openSheet(page, baseURL);
        const read = (theme) => pane(page, theme).evaluate((root) => {
            const card = root.querySelector(".openclaw-card");
            const input = root.querySelector('[data-group="fields"] .openclaw-input');
            return {
                card: getComputedStyle(card).backgroundColor,
                field: getComputedStyle(input).boxShadow,
                fieldBackground: getComputedStyle(input).backgroundColor,
            };
        });
        const dark = await read("dark");
        const light = await read("light");
        expect(dark.card).toBe("rgb(31, 32, 36)");
        expect(light.card).toBe("rgb(255, 255, 255)");
        expect(dark.field).not.toBe("none");
        expect(light.field).not.toBe("none");
        expect(dark.field).not.toBe(light.field);
        expect(dark.fieldBackground).toBe("rgb(16, 17, 20)");
        expect(light.fieldBackground).toBe("rgb(255, 255, 255)");
    });

    test("a select that carries the input class draws the select face, never the text-field well", async ({ page, baseURL }) => {
        await openSheet(page, baseURL);
        const faceOf = (theme, sample) => pane(page, theme).locator(`[data-sample="${sample}"]`).evaluate((node) => {
            const style = getComputedStyle(node);
            return {
                image: style.backgroundImage,
                color: style.backgroundColor,
                shadow: style.boxShadow,
                text: style.color,
                height: node.getBoundingClientRect().height,
            };
        });
        const faces = {};
        for (const theme of THEMES) {
            const select = await faceOf(theme, "select");
            const inputClass = await faceOf(theme, "input-class");
            expect(inputClass, `${theme}: enabled select with the input class`).toEqual(select);
            expect(await faceOf(theme, "input-class-disabled"), `${theme}: disabled select with the input class`).toEqual(
                await faceOf(theme, "select-disabled"),
            );
            // The face is a raised gradient, not the text-field well: a text field has no background image.
            expect(inputClass.image).not.toBe("none");
            faces[theme] = inputClass;
        }
        // A text field keeps the well and the field edge in the same theme.
        const field = await pane(page, "dark").locator('[data-group="fields"] .openclaw-input').first().evaluate((node) => ({
            image: getComputedStyle(node).backgroundImage,
            color: getComputedStyle(node).backgroundColor,
        }));
        expect(field.image).toBe("none");
        expect(faces.dark.image).not.toBe(faces.light.image);
    });

    test("no text is under 11px and nothing is forced to upper case by CSS", async ({ page, baseURL }) => {
        await openSheet(page, baseURL);
        for (const theme of THEMES) {
            const offenders = await pane(page, theme).evaluate((root) => {
                const found = [];
                for (const element of root.querySelectorAll("*")) {
                    const hasText = [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
                    if (!hasText) continue;
                    const style = getComputedStyle(element);
                    if (parseFloat(style.fontSize) < 11) found.push(`${element.className} font-size ${style.fontSize}`);
                    if (style.textTransform === "uppercase") found.push(`${element.className} text-transform uppercase`);
                }
                return found;
            });
            expect(offenders, `${theme} theme`).toEqual([]);
        }
    });

    test("the legacy twins render like the canonical classes", async ({ page, baseURL }) => {
        await openSheet(page, baseURL);
        const pairs = [
            ["btn", '[data-group="buttons"] .openclaw-btn:not(.openclaw-btn-primary):not(.openclaw-btn-danger):not(.openclaw-btn-success):not(.openclaw-btn-sm):not(.secondary):not([disabled])'],
            ["primary", '[data-group="buttons"] .openclaw-btn-primary:not([disabled])'],
            ["danger", '[data-group="buttons"] .openclaw-btn-danger'],
            ["input", '[data-group="fields"] .openclaw-input:not([disabled])'],
            ["badge", '[data-group="chips"] .openclaw-badge.approved'],
        ];
        const props = ["backgroundImage", "backgroundColor", "boxShadow", "color", "borderRadius", "minHeight", "fontSize", "fontWeight", "paddingLeft"];
        for (const theme of THEMES) {
            for (const [twin, canonicalSelector] of pairs) {
                const result = await pane(page, theme).evaluate((root, args) => {
                    const canonical = root.querySelector(args.canonicalSelector);
                    const legacy = root.querySelector(`[data-twin="${args.twin}"]`);
                    const read = (element) => Object.fromEntries(args.props.map((name) => [name, getComputedStyle(element)[name]]));
                    return { canonical: read(canonical), legacy: read(legacy) };
                }, { twin, canonicalSelector, props });
                expect(result.legacy, `${theme} ${twin}`).toEqual(result.canonical);
            }
        }
    });

    test("states: keyboard focus ring, hover face and pressed offset", async ({ page, baseURL }) => {
        await openSheet(page, baseURL);
        for (const theme of THEMES) {
            const button = pane(page, theme).locator('[data-group="buttons"] .openclaw-btn').first();
            const face = () => button.evaluate((element) => getComputedStyle(element).backgroundImage);

            const resting = await face();
            await button.hover();
            const hovered = await face();
            expect(hovered, `${theme} hover face`).not.toBe(resting);

            await page.mouse.down();
            const pressed = await button.evaluate((element) => getComputedStyle(element).transform);
            await page.mouse.up();
            expect(pressed, `${theme} pressed`).toBe("matrix(1, 0, 0, 1, 0, 1)");

            await page.mouse.move(0, 0);
            await button.focus();
            await page.keyboard.press("Shift+Tab");
            await page.keyboard.press("Tab");
            const ring = await button.evaluate((element) => {
                const style = getComputedStyle(element);
                return [style.outlineStyle, style.outlineWidth];
            });
            expect(ring, `${theme} focus ring`).toEqual(["solid", "2px"]);
        }
    });

    test("reduced motion drops the pressed offset and forced colours keep borders", async ({ page, baseURL }) => {
        await page.emulateMedia({ reducedMotion: "reduce" });
        await openSheet(page, baseURL);
        const button = pane(page, "dark").locator('[data-group="buttons"] .openclaw-btn').first();
        await button.hover();
        await page.mouse.down();
        expect(await button.evaluate((element) => getComputedStyle(element).transform)).toBe("none");
        await page.mouse.up();

        await page.emulateMedia({ forcedColors: "active" });
        const border = await button.evaluate((element) => {
            const style = getComputedStyle(element);
            return [style.borderTopStyle, style.borderTopWidth];
        });
        expect(border).toEqual(["solid", "1px"]);
    });

    test("owned surfaces outside the sidebar root follow the host theme, and a switch re-themes an open modal", async ({ page, baseURL }) => {
        await openSheet(page, baseURL);
        const colors = (selector) => page.evaluate((query) => {
            const element = document.querySelector(query);
            return element ? getComputedStyle(element).backgroundColor : null;
        }, selector);
        const setHost = (scheme) => page.evaluate((value) => { document.documentElement.style.colorScheme = value; }, scheme);
        const expected = {
            dark: { toast: "rgb(43, 44, 49)", modal: "rgb(31, 32, 36)", boundaryWell: "rgb(16, 17, 20)" },
            light: { toast: "rgb(230, 231, 236)", modal: "rgb(255, 255, 255)", boundaryWell: "rgb(255, 255, 255)" },
        };

        for (const theme of THEMES) {
            await setHost(theme);
            await page.evaluate(() => {
                document.body.querySelectorAll(".openclaw-toast, .sheet-boundary").forEach((node) => node.remove());
                window.__sheetSurfaces.showToast("Sheet toast", "info", { persist: false, durationMs: 600000 });
                const holder = document.createElement("div");
                holder.className = "sheet-boundary";
                document.body.appendChild(holder);
                new window.__sheetSurfaces.ErrorBoundary("Sheet").showFallback(holder, new Error("sample"));
            });
            expect(await colors(".openclaw-toast"), `${theme} toast`).toBe(expected[theme].toast);
            expect(await colors(".sheet-boundary code"), `${theme} error boundary code`).toBe(expected[theme].boundaryWell);
        }

        // A modal opened in a dark host follows the switch to light and back while it stays open.
        await setHost("dark");
        await page.evaluate(() => window.__sheetSurfaces.showHelpModal("Sheet modal", "<p>Body</p>"));
        expect(await colors(".openclaw-modal"), "dark modal").toBe(expected.dark.modal);
        await setHost("light");
        await expect.poll(() => colors(".openclaw-modal")).toBe(expected.light.modal);
        await expect.poll(() => colors(".openclaw-modal-overlay")).toBe("rgba(0, 0, 0, 0.35)");
        await setHost("dark");
        await expect.poll(() => colors(".openclaw-modal")).toBe(expected.dark.modal);
        await expect.poll(() => colors(".openclaw-modal-overlay")).toBe("rgba(0, 0, 0, 0.5)");
    });

    test("owned overlays outside the sidebar root draw the sidebar font family and body size in both themes", async ({ page, baseURL }) => {
        await openSheet(page, baseURL);
        const setHost = (scheme) => page.evaluate((value) => { document.documentElement.style.colorScheme = value; }, scheme);
        // The expected family is whatever the themed sidebar root draws, never a literal: the overlays must read the same token.
        const read = (selector) => page.evaluate((query) => {
            const element = document.querySelector(query);
            if (!element) return null;
            const style = getComputedStyle(element);
            return { family: style.fontFamily, size: style.fontSize };
        }, selector);
        const expectedSizes = {
            ".openclaw-toast": "12px",
            ".openclaw-error-boundary": "13px",
            ".openclaw-error-boundary h3": "14px",
            ".openclaw-modal-overlay": "13px",
            ".openclaw-modal-header": "14px",
            ".openclaw-modal-body": "13px",
        };

        for (const theme of THEMES) {
            await setHost(theme);
            await page.evaluate(() => {
                document.body.querySelectorAll(".openclaw-toast, .sheet-boundary, .openclaw-modal-overlay").forEach((node) => node.remove());
                window.__sheetSurfaces.showToast("Sheet toast", "info", { persist: false, durationMs: 600000 });
                const holder = document.createElement("div");
                holder.className = "sheet-boundary";
                document.body.appendChild(holder);
                new window.__sheetSurfaces.ErrorBoundary("Sheet").showFallback(holder, new Error("sample"));
                window.__sheetSurfaces.showHelpModal("Sheet modal", "<p>Body</p>");
            });
            const container = await read(`#pane-${theme}`);
            expect(container.family, `${theme} container family`).toContain("Segoe UI");
            expect(container.size, `${theme} container size`).toBe("13px");
            for (const [selector, size] of Object.entries(expectedSizes)) {
                const drawn = await read(selector);
                expect(drawn, `${theme} ${selector} exists`).not.toBeNull();
                expect(drawn.family, `${theme} ${selector} family`).toBe(container.family);
                expect(drawn.size, `${theme} ${selector} size`).toBe(size);
            }
        }
    });

    test("captures the sheet for review when a directory is given", async ({ page, baseURL }) => {
        const directory = process.env.OPENCLAW_SHEET_DIR;
        test.skip(!directory, "set OPENCLAW_SHEET_DIR to capture the review pictures");
        await openSheet(page, baseURL);
        for (const theme of THEMES) {
            await pane(page, theme).screenshot({ path: path.join(directory, `component-sheet-${theme}.png`) });
        }
    });
});
