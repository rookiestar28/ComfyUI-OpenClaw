import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../web/openclaw_api.js", () => ({
    openclawApi: {
        getCapabilities: vi.fn(async () => ({ ok: false })),
        fetch: vi.fn(async () => ({ ok: false })),
        _path: vi.fn((path) => path),
    },
}));

const { jobMonitorTab } = await import("../../../web/tabs/job_monitor_tab.js");

// The Jobs tab's own controls (the prompt_id field, "Add" and the row remove button) carried no OpenClaw class and drew
// browser defaults. They take the shared field, button and icon-button classes, each written with its legacy twin.

beforeEach(() => {
    document.body.replaceChildren();
    localStorage.clear();
    localStorage.setItem(
        "openclaw-job-monitor-jobs",
        JSON.stringify([{ promptId: "abcdef0123456789abcdef", traceId: null, timeline: [], status: "completed", outputs: [], addedAt: 1 }]),
    );
});

async function renderTab() {
    const container = document.createElement("div");
    document.body.appendChild(container);
    await jobMonitorTab.render(container);
    return container;
}

describe("job monitor controls", () => {
    it("the prompt_id field takes the shared field class with its legacy twin", async () => {
        const input = (await renderTab()).querySelector('input[placeholder="prompt_id"]');
        expect(input.classList.contains("openclaw-input")).toBe(true);
        expect(input.classList.contains("moltbot-input")).toBe(true);
    });

    it("Add takes the shared secondary button class with its legacy twin and keeps its text", async () => {
        const container = await renderTab();
        const add = [...container.querySelectorAll("button")].find((button) => button.textContent === "Add");
        expect(add.classList.contains("openclaw-btn")).toBe(true);
        expect(add.classList.contains("moltbot-btn")).toBe(true);
    });

    it("the row remove button takes the shared icon button class with its legacy twin and keeps its name", async () => {
        const remove = (await renderTab()).querySelector('button[title="Remove"]');
        // Board 06 draws a 14 px cross icon, not the text glyph; the button keeps its title and gains the same name.
        expect(remove.getAttribute("aria-label")).toBe("Remove");
        expect(remove.textContent.trim()).toBe("");
        expect(remove.children).toHaveLength(1);
        expect(remove.firstElementChild.tagName.toLowerCase()).toBe("svg");
        expect(remove.firstElementChild.getAttribute("aria-hidden")).toBe("true");
        expect(remove.firstElementChild.getAttribute("width")).toBe("14");
        expect(remove.classList.contains("openclaw-btn-icon")).toBe(true);
        expect(remove.classList.contains("moltbot-btn-icon")).toBe(true);
    });

    it("the controls keep working: Add tracks an id and Remove drops it", async () => {
        const container = await renderTab();
        const input = container.querySelector('input[placeholder="prompt_id"]');
        const add = [...container.querySelectorAll("button")].find((button) => button.textContent === "Add");
        input.value = "second-id-0000000000";
        add.click();
        expect(container.querySelectorAll(".openclaw-job-row")).toHaveLength(2);
        container.querySelector('button[title="Remove"]').click();
        expect(container.querySelectorAll(".openclaw-job-row")).toHaveLength(1);
    });
});
