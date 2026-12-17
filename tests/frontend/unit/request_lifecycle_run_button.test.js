import { beforeEach, describe, expect, it } from "vitest";

import { createRequestLifecycleController } from "../../../web/openclaw_utils.js";

// The run button of a request lifecycle is hidden while a request runs (the default, unchanged) or, when the caller
// opts in with { runButton: "disable" }, stays visible and is disabled for the duration of the request.

let container;
let run;
let loading;

beforeEach(() => {
    document.body.replaceChildren();
    container = document.createElement("div");
    container.innerHTML = '<div id="loading" style="display:none"><span id="stage"></span><span id="elapsed"></span></div><button id="run">Go</button>';
    document.body.appendChild(container);
    run = container.querySelector("#run");
    loading = container.querySelector("#loading");
});

const selectors = { loading: "#loading", runButton: "#run", stage: "#stage", elapsed: "#elapsed" };

describe("default mode (hide)", () => {
    it("hides the run button on begin and shows it as a block on end, without touching disabled", () => {
        const lifecycle = createRequestLifecycleController(container, selectors);
        lifecycle.begin();
        expect(run.style.display).toBe("none");
        expect(loading.style.display).toBe("block");
        expect(run.disabled).toBe(false);
        lifecycle.end();
        expect(run.style.display).toBe("block");
        expect(loading.style.display).toBe("none");
        expect(run.disabled).toBe(false);
    });

    it("leaves a run button that was disabled for its own reason disabled", () => {
        run.disabled = true;
        const lifecycle = createRequestLifecycleController(container, selectors);
        lifecycle.begin();
        lifecycle.end();
        expect(run.disabled).toBe(true);
    });

    it("an unknown option value behaves as the default", () => {
        for (const value of ["", "off", "DISABLE", undefined, null, 1]) {
            const lifecycle = createRequestLifecycleController(container, selectors, { runButton: value });
            lifecycle.begin();
            expect(run.style.display, `value ${String(value)}`).toBe("none");
            expect(run.disabled, `value ${String(value)}`).toBe(false);
            lifecycle.end();
            expect(run.style.display).toBe("block");
        }
    });

    it("a missing options argument behaves as the default", () => {
        const lifecycle = createRequestLifecycleController(container, selectors, undefined);
        lifecycle.begin();
        expect(run.style.display).toBe("none");
        lifecycle.end();
    });
});

describe("disable mode", () => {
    it("keeps the button visible and disabled while running, and enabled again after end", () => {
        const lifecycle = createRequestLifecycleController(container, selectors, { runButton: "disable" });
        lifecycle.begin();
        expect(run.disabled).toBe(true);
        expect(run.style.display).toBe("");
        expect(loading.style.display).toBe("block");
        lifecycle.end();
        expect(run.disabled).toBe(false);
        expect(run.style.display).toBe("");
        expect(loading.style.display).toBe("none");
    });

    it("never touches style.display, even when the caller set one", () => {
        run.style.display = "inline-flex";
        const lifecycle = createRequestLifecycleController(container, selectors, { runButton: "disable" });
        lifecycle.begin();
        expect(run.style.display).toBe("inline-flex");
        lifecycle.end();
        expect(run.style.display).toBe("inline-flex");
    });

    it("restores a button that was already disabled to disabled, not to enabled", () => {
        run.disabled = true;
        const lifecycle = createRequestLifecycleController(container, selectors, { runButton: "disable" });
        lifecycle.begin();
        expect(run.disabled).toBe(true);
        lifecycle.end();
        expect(run.disabled).toBe(true);
    });

    it("cancel restores the prior state too, and reports whether a request was running", () => {
        const lifecycle = createRequestLifecycleController(container, selectors, { runButton: "disable" });
        expect(lifecycle.cancel()).toBe(false);
        expect(run.disabled).toBe(false);
        lifecycle.begin();
        expect(lifecycle.cancel()).toBe(true);
        expect(run.disabled).toBe(false);
        run.disabled = true;
        lifecycle.begin();
        lifecycle.cancel();
        expect(run.disabled).toBe(true);
    });

    it("two begins in a row restore the original state, not the disabled state of the first begin", () => {
        const lifecycle = createRequestLifecycleController(container, selectors, { runButton: "disable" });
        const first = lifecycle.begin();
        const second = lifecycle.begin();
        expect(first.aborted).toBe(true);
        expect(second.aborted).toBe(false);
        expect(run.disabled).toBe(true);
        lifecycle.end();
        expect(run.disabled).toBe(false);
    });

    it("two begins in a row keep a button that was disabled before the first begin disabled", () => {
        run.disabled = true;
        const lifecycle = createRequestLifecycleController(container, selectors, { runButton: "disable" });
        lifecycle.begin();
        lifecycle.begin();
        lifecycle.end();
        expect(run.disabled).toBe(true);
    });

    it("an end without a begin leaves the button as it is", () => {
        run.disabled = true;
        const lifecycle = createRequestLifecycleController(container, selectors, { runButton: "disable" });
        lifecycle.end();
        expect(run.disabled).toBe(true);
    });

    it("a missing run button is tolerated", () => {
        run.remove();
        const lifecycle = createRequestLifecycleController(container, selectors, { runButton: "disable" });
        lifecycle.begin();
        lifecycle.end();
        expect(loading.style.display).toBe("none");
    });
});
