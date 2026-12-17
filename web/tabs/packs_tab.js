import { openclawApi } from "../openclaw_api.js";
import { showError, clearError } from "../openclaw_utils.js";
import { createPackageIcon } from "../openclaw_icons.js";
import { escapeHtml } from "../openclaw_text_safety.js";

export const PacksTab = {
    id: "packs",
    title: "Packs",
    icon: "pi pi-box",

    render(container) {
        // --- 1. Static Layout ---
        // One scrolling page: the page title, the shared error banner, the Refresh / Import pair, then one list card.
        container.innerHTML = `
            <div class="openclaw-panel">
                <div class="openclaw-scroll-area openclaw-packs-page">
                    <h2 class="openclaw-page-title">Asset Packs</h2>
                    <div class="openclaw-error-box" style="display:none"></div>
                    <input type="file" id="pack-import-input" accept=".zip" hidden>
                    <div class="openclaw-actions-pair" id="pack-toolbar">
                        <button class="openclaw-btn" id="pack-refresh-btn">Refresh</button>
                        <button class="openclaw-btn openclaw-btn-primary" id="pack-import-btn">Import Pack</button>
                    </div>
                    <div id="pack-list" class="openclaw-list-card openclaw-pack-list"></div>
                </div>
            </div>
        `;

        // --- 2. State & References ---
        const ui = {
            list: container.querySelector("#pack-list"),
            importBtn: container.querySelector("#pack-import-btn"),
            importInput: container.querySelector("#pack-import-input"),
            refreshBtn: container.querySelector("#pack-refresh-btn"),
        };

        // --- 3. View Logic ---

        // The loading and empty states are one recessed block with a package icon and a short line of text.
        const showState = (text) => {
            const state = document.createElement("div");
            state.className = "openclaw-pack-state";
            const label = document.createElement("span");
            label.textContent = text;
            state.append(createPackageIcon(28), label);
            ui.list.replaceChildren(state);
        };

        const renderListItem = (pack) => {
            const name = escapeHtml(pack.name);
            const version = escapeHtml(pack.version);
            return `
                <div class="openclaw-list-item openclaw-pack-item">
                    <div class="openclaw-pack-head">
                        <span class="openclaw-pack-name">${name} <span class="openclaw-pack-version">v${version}</span></span>
                        <span class="openclaw-pack-desc">${escapeHtml(pack.description || "No description")}</span>
                        <span class="openclaw-pack-meta">Author: ${escapeHtml(pack.author || "Unknown")} • Type: ${escapeHtml(pack.type)}</span>
                    </div>
                    <div class="openclaw-actions-pair openclaw-pack-actions">
                        <button class="openclaw-btn" data-action="export" data-name="${name}" data-version="${version}">Export</button>
                        <button class="openclaw-btn openclaw-btn-danger" data-action="delete" data-name="${name}" data-version="${version}">Uninstall</button>
                    </div>
                </div>
            `;
        };

        const renderList = (packs) => {
            if (!packs || packs.length === 0) {
                showState("No packs installed.");
                return;
            }
            ui.list.innerHTML = packs.map(renderListItem).join("");
        };

        // --- 4. Logic ---

        const loadPacks = async () => {
            clearError(container);
            showState("Loading...");

            try {
                const res = await openclawApi.getPacks();
                if (res.ok) {
                    renderList(res.data.packs || []);
                } else {
                    ui.list.replaceChildren();
                    showError(container, res.error);
                }
            } catch (e) {
                ui.list.replaceChildren();
                showError(container, "Failed to load packs: " + e.message);
            }
        };

        const handleImport = async (file) => {
            if (!file) return;
            const confirmOverwrite = confirm("Importing pack. Overwrite existing versions if present?");

            ui.importBtn.disabled = true;
            ui.importBtn.textContent = "Importing...";

            try {
                const res = await openclawApi.importPack(file, confirmOverwrite);
                if (res.ok) {
                    alert(`Pack ${res.data.pack.name} v${res.data.pack.version} installed successfully.`);
                    loadPacks();
                } else {
                    showError(container, `Import failed: ${res.error}`);
                }
            } catch (e) {
                showError(container, `Import failed: ${e.message}`);
            } finally {
                ui.importBtn.disabled = false;
                ui.importBtn.textContent = "Import Pack";
                ui.importInput.value = ""; // Reset
            }
        };

        const handleExport = async (name, version) => {
            // Trigger download via API client helper (which handles headers/blob)
            // Or use createObjectURL
            try {
                const res = await openclawApi.exportPack(name, version);
                if (res.ok) {
                    // Create object URL and click
                    const url = window.URL.createObjectURL(res.data);
                    const a = document.createElement("a");
                    a.style.display = "none";
                    a.href = url;
                    // Filename is usually in Content-Disposition but we can construct one
                    a.download = `${name}-${version}.zip`;
                    document.body.appendChild(a);
                    a.click();
                    window.URL.revokeObjectURL(url);
                    document.body.removeChild(a);
                } else {
                    showError(container, `Export failed: ${res.error}`);
                }
            } catch (e) {
                showError(container, `Export failed: ${e.message}`);
            }
        };

        const handleDelete = async (name, version) => {
            if (!confirm(`Uninstall pack ${name} v${version}? This cannot be undone.`)) return;

            try {
                const res = await openclawApi.deletePack(name, version);
                if (res.ok) {
                    loadPacks();
                } else {
                    showError(container, `Uninstall failed: ${res.error}`);
                }
            } catch (e) {
                showError(container, `Uninstall failed: ${e.message}`);
            }
        };

        // --- 5. Event Binding ---

        ui.refreshBtn.onclick = loadPacks;
        ui.importBtn.onclick = () => ui.importInput.click();
        ui.importInput.onchange = (e) => handleImport(e.target.files[0]);

        ui.list.onclick = (e) => {
            const btn = e.target.closest("button[data-action]");
            if (!btn) return;

            const action = btn.dataset.action;
            const name = btn.dataset.name;
            const version = btn.dataset.version;

            if (action === "export") handleExport(name, version);
            else if (action === "delete") handleDelete(name, version);
        };

        // Initial Load
        loadPacks();
    }
};
