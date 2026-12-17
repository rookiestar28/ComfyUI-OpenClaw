import { openclawApi } from "../openclaw_api.js";
import { tabManager } from "../openclaw_tabs.js";
import {
    showError,
    clearError,
    parseJsonOrThrow,
    normalizeLegacyClassNames,
} from "../openclaw_utils.js";
import {
    normalizeLibraryCategory,
    filterLibraryItems,
    getLibraryApplyTarget,
    readLibraryItems,
} from "./library_tab_state.js";
import { escapeHtml } from "../openclaw_text_safety.js";

// An item's action row is Edit, Del, then the apply buttons, so the destructive button sits before the primary at the
// far right; the row's column count is the number of buttons (board 09).
function renderApplyButtons(preset) {
    const id = escapeHtml(preset.id);
    if (preset.category === "prompt") {
        return `
            <button class="openclaw-btn" data-action="apply-refiner" data-id="${id}">Refine</button>
            <button class="openclaw-btn openclaw-btn-primary" data-action="apply" data-id="${id}">Plan</button>
        `;
    }
    if (preset.category === "params") {
        return `<button class="openclaw-btn openclaw-btn-primary" data-action="apply" data-id="${id}">Use</button>`;
    }
    return "";
}

function renderPresetItem(preset) {
    const id = escapeHtml(preset.id);
    const applyButtons = renderApplyButtons(preset);
    const buttonCount = 2 + (applyButtons ? (preset.category === "prompt" ? 2 : 1) : 0);
    return `
        <div class="openclaw-list-item openclaw-asset-item">
            <div class="openclaw-asset-head">
                <span class="openclaw-asset-name">${escapeHtml(preset.name)}</span>
                <span><span class="openclaw-asset-tag">${escapeHtml(preset.category)}</span></span>
            </div>
            <div class="openclaw-asset-actions openclaw-asset-actions-${buttonCount}">
                <button class="openclaw-btn" data-action="edit" data-id="${id}">Edit</button>
                <button class="openclaw-btn openclaw-btn-danger" data-action="delete" data-id="${id}">Del</button>
                ${applyButtons}
            </div>
        </div>
    `;
}

function renderPackItem(pack) {
    const name = escapeHtml(pack.name);
    const version = escapeHtml(pack.version);
    return `
        <div class="openclaw-list-item openclaw-asset-item">
            <div class="openclaw-asset-head">
                <span class="openclaw-asset-name">${name} <span class="openclaw-asset-meta">v${version}</span></span>
                <span class="openclaw-asset-byline">
                    <span class="openclaw-asset-tag openclaw-asset-tag-info">${escapeHtml(pack.type)}</span>
                    <span class="openclaw-asset-meta">by ${escapeHtml(pack.author)}</span>
                </span>
            </div>
            <div class="openclaw-asset-actions openclaw-asset-actions-2">
                <button class="openclaw-btn" data-action="export-pack" data-name="${name}" data-ver="${version}">Export</button>
                <button class="openclaw-btn openclaw-btn-danger" data-action="delete-pack" data-name="${name}" data-ver="${version}">Uninst</button>
            </div>
        </div>
    `;
}

export const LibraryTab = {
    id: "library",
    title: "Library",
    icon: "pi pi-book",

    render(container) {
        container.innerHTML = `
            <div class="openclaw-panel">
                <div class="openclaw-scroll-area openclaw-library-page">
                    <h2 class="openclaw-page-title">Asset Library</h2>
                    <div class="openclaw-error-box" style="display:none"></div>
                    <input type="text" id="lib-search" class="openclaw-input" placeholder="Search..." aria-label="Search">
                    <div class="openclaw-toolbar openclaw-filter-row">
                        <div id="lib-filter-btns" class="openclaw-segmented" role="group" aria-label="Category">
                            <button class="openclaw-segment" data-cat="all" aria-pressed="true">All</button>
                            <button class="openclaw-segment" data-cat="prompt" aria-pressed="false">Prompts</button>
                            <button class="openclaw-segment" data-cat="params" aria-pressed="false">Params</button>
                            <button class="openclaw-segment" data-cat="packs" aria-pressed="false">Packs</button>
                        </div>
                        <button class="openclaw-btn" id="lib-new-btn">+ New</button>
                    </div>
                    <input type="file" id="lib-pack-upload" accept=".zip" hidden>
                    <div id="lib-list" class="openclaw-list-card openclaw-asset-list">
                        <div class="openclaw-asset-note">Loading...</div>
                    </div>
                </div>
            </div>

            <div id="lib-editor-overlay" class="openclaw-dialog-scrim" style="display:none;">
                <div id="lib-editor" class="openclaw-dialog" role="dialog" aria-modal="true" aria-labelledby="lib-editor-title">
                    <span id="lib-editor-title" class="openclaw-dialog-title">Edit Preset</span>
                    <input type="hidden" id="lib-edit-id">
                    <div class="openclaw-input-group">
                        <label class="openclaw-label" for="lib-edit-name">Name</label>
                        <input type="text" id="lib-edit-name" class="openclaw-input">
                    </div>
                    <div class="openclaw-input-group">
                        <label class="openclaw-label" for="lib-edit-cat">Category</label>
                        <select id="lib-edit-cat" class="openclaw-select">
                            <option value="general">General</option>
                            <option value="prompt">Prompt</option>
                            <option value="params">Params</option>
                        </select>
                    </div>
                    <div class="openclaw-input-group">
                        <label class="openclaw-label" for="lib-edit-params-json">Content (JSON)</label>
                        <textarea id="lib-edit-params-json" class="openclaw-textarea openclaw-textarea-fixed openclaw-textarea-json"></textarea>
                    </div>
                    <div class="openclaw-actions-pair">
                        <button class="openclaw-btn" id="lib-editor-cancel">Cancel</button>
                        <button class="openclaw-btn openclaw-btn-primary" id="lib-editor-save">Save</button>
                    </div>
                </div>
            </div>
        `;
        normalizeLegacyClassNames(container);

        const ui = {
            list: container.querySelector("#lib-list"),
            search: container.querySelector("#lib-search"),
            filters: container.querySelector("#lib-filter-btns"),
            newBtn: container.querySelector("#lib-new-btn"),
            packUpload: container.querySelector("#lib-pack-upload"),
            modal: {
                overlay: container.querySelector("#lib-editor-overlay"),
                title: container.querySelector("#lib-editor-title"),
                id: container.querySelector("#lib-edit-id"),
                name: container.querySelector("#lib-edit-name"),
                cat: container.querySelector("#lib-edit-cat"),
                content: container.querySelector("#lib-edit-params-json"),
                save: container.querySelector("#lib-editor-save"),
                cancel: container.querySelector("#lib-editor-cancel"),
            },
        };

        const currentState = {
            category: null,
            items: [],
        };

        const renderList = () => {
            const filtered = filterLibraryItems(currentState.items, ui.search.value);
            if (filtered.length === 0) {
                ui.list.innerHTML = '<div class="openclaw-asset-note">No items found.</div>';
                return;
            }

            ui.list.innerHTML = currentState.category === "packs"
                ? filtered.map(renderPackItem).join("")
                : filtered.map(renderPresetItem).join("");
            normalizeLegacyClassNames(ui.list);
        };

        const loadContent = async () => {
            clearError(container);
            ui.list.innerHTML = '<div class="openclaw-asset-note">Loading...</div>';

            const category = normalizeLibraryCategory(currentState.category);
            const res = category === "packs"
                ? await openclawApi.getPacks()
                : await openclawApi.listPresets(category);

            if (res.ok) {
                currentState.items = readLibraryItems(category, res.data);
                renderList();
            } else {
                ui.list.innerHTML = "";
                showError(container, res.error);
            }
        };

        const openModal = (preset = null) => {
            ui.modal.overlay.style.display = "flex";
            if (preset) {
                ui.modal.title.textContent = "Edit Preset";
                ui.modal.id.value = preset.id;
                ui.modal.name.value = preset.name;
                ui.modal.cat.value = preset.category;
                ui.modal.content.value = JSON.stringify(preset.content, null, 2);
                return;
            }

            ui.modal.title.textContent = "New Preset";
            ui.modal.id.value = "";
            ui.modal.name.value = "New Preset";
            ui.modal.cat.value = "general";
            ui.modal.content.value = "{}";
        };

        const closeModal = () => {
            ui.modal.overlay.style.display = "none";
        };

        const savePreset = async () => {
            const id = ui.modal.id.value;
            const name = ui.modal.name.value.trim();
            const category = ui.modal.cat.value;
            let content;

            try {
                content = parseJsonOrThrow(ui.modal.content.value, "Content must be valid JSON");
            } catch (error) {
                alert(error.message);
                return;
            }

            if (!name) {
                alert("Name required");
                return;
            }

            ui.modal.save.textContent = "Saving...";
            ui.modal.save.disabled = true;

            const res = id
                ? await openclawApi.updatePreset(id, { name, category, content })
                : await openclawApi.createPreset({ name, category, content });

            ui.modal.save.textContent = "Save";
            ui.modal.save.disabled = false;

            if (res.ok) {
                closeModal();
                loadContent();
            } else {
                alert(`Save failed: ${res.error}`);
            }
        };

        const deleteItem = async (idOrName, version = null) => {
            if (!confirm("Are you sure you want to delete this item?")) return;

            const res = currentState.category === "packs"
                ? await openclawApi.deletePack(idOrName, version)
                : await openclawApi.deletePreset(idOrName);

            if (res.ok) {
                loadContent();
            } else {
                alert(`Delete failed: ${res.error}`);
            }
        };

        function applyPreset(preset, explicitTarget = null) {
            const targetTabId = getLibraryApplyTarget(preset, explicitTarget);
            if (!targetTabId) return;

            tabManager.activateTab(targetTabId);
            setTimeout(() => {
                try {
                    const content = preset.content;
                    if (targetTabId === "planner") {
                        const pos = document.getElementById("planner-out-pos");
                        const neg = document.getElementById("planner-out-neg");
                        const resDiv = document.getElementById("planner-results");
                        if (resDiv) resDiv.style.display = "flex";
                        if (pos && content.positive) pos.value = content.positive;
                        if (neg && content.negative) neg.value = content.negative;
                    } else if (targetTabId === "variants") {
                        const baseParams = document.getElementById("var-base-params");
                        if (baseParams && content.params) {
                            baseParams.value = JSON.stringify(content.params, null, 2);
                        }
                    } else if (targetTabId === "refiner") {
                        const pos = document.getElementById("refiner-orig-pos");
                        const neg = document.getElementById("refiner-orig-neg");
                        if (pos && content.positive) pos.value = content.positive;
                        if (neg && content.negative) neg.value = content.negative;
                    }
                } catch (error) {
                    console.error("Failed to apply preset:", error);
                    alert("Error applying preset to target tab.");
                }
            }, 100);
        }

        ui.search.addEventListener("input", renderList);

        ui.filters.addEventListener("click", (event) => {
            const btn = event.target.closest("button[data-cat]");
            if (!btn) return;

            // The current filter is marked by aria-pressed (the segmented control draws it), not by a primary button.
            ui.filters
                .querySelectorAll("button[data-cat]")
                .forEach((button) => button.setAttribute("aria-pressed", String(button === btn)));

            currentState.category = btn.dataset.cat || null;
            ui.newBtn.textContent = currentState.category === "packs" ? "Import" : "+ New";
            loadContent();
        });

        ui.newBtn.addEventListener("click", () => {
            if (currentState.category === "packs") {
                ui.packUpload.click();
                return;
            }
            openModal();
        });

        ui.packUpload.addEventListener("change", async () => {
            const file = ui.packUpload.files[0];
            if (!file) return;

            ui.list.innerHTML = '<div class="openclaw-asset-note">Importing Pack...</div>';
            const res = await openclawApi.importPack(file, false);
            if (res.ok) {
                alert(`Imported ${res.data.pack.name} v${res.data.pack.version}`);
                loadContent();
            } else {
                showError(container, res.error);
                setTimeout(loadContent, 2000);
            }
            ui.packUpload.value = "";
        });

        ui.list.addEventListener("click", async (event) => {
            const btn = event.target.closest("button[data-action]");
            if (!btn) return;
            const action = btn.dataset.action;

            if (action === "edit") {
                const res = await openclawApi.getPreset(btn.dataset.id);
                if (res.ok) openModal(res.data);
                else showError(container, "Failed to load preset details");
            } else if (action === "delete") {
                await deleteItem(btn.dataset.id);
            } else if (action === "delete-pack") {
                await deleteItem(btn.dataset.name, btn.dataset.ver);
            } else if (action === "export-pack") {
                const res = await openclawApi.exportPack(btn.dataset.name, btn.dataset.ver);
                if (res.ok) {
                    const url = window.URL.createObjectURL(res.data);
                    const link = document.createElement("a");
                    link.href = url;
                    link.download = `${btn.dataset.name}-${btn.dataset.ver}.zip`;
                    document.body.appendChild(link);
                    link.click();
                    link.remove();
                    setTimeout(() => window.URL.revokeObjectURL(url), 1000);
                } else {
                    showError(container, res.error);
                }
            } else if (action === "apply" || action === "apply-refiner") {
                const res = await openclawApi.getPreset(btn.dataset.id);
                if (res.ok) {
                    applyPreset(res.data, action === "apply-refiner" ? "refiner" : null);
                } else {
                    showError(container, "Failed to load preset for apply");
                }
            }
        });

        ui.modal.cancel.addEventListener("click", closeModal);
        ui.modal.save.addEventListener("click", savePreset);
        ui.modal.overlay.addEventListener("click", (event) => {
            if (event.target === ui.modal.overlay) closeModal();
        });

        loadContent();
    },
};
