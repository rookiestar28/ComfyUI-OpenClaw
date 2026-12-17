
import { openclawApi } from "../openclaw_api.js";
import { createAlertIcon } from "../openclaw_icons.js";
import { buildLegacyAliasClassTokens, makeEl, showToast, parseJsonOrThrow } from "../openclaw_utils.js";
import { formatSnapshotTime, readSnapshotList } from "./explorer_tab_state.js";

/**
 * F28: Explorer Tab
 * Visualizes available specific Nodes and Models to help debugging.
 * Includes R42 Preflight Diagnostics and R47 Workflow Checkpoints.
 */
export const ExplorerTab = {
    id: "explorer",
    title: "Explorer",
    icon: "pi pi-compass",
    render: async (container) => {
        container.innerHTML = "";

        // One scrolling page: the page title, then the Inventory card, then the Preflight Diagnostics card.
        const panel = makeEl("div", "openclaw-panel");
        const page = makeEl("div", "openclaw-scroll-area openclaw-explorer-page");
        const pageTitle = makeEl("h2", "openclaw-page-title", "Explorer");
        page.appendChild(pageTitle);
        panel.appendChild(page);
        container.appendChild(panel);

        // --- Inventory card ---
        const inventoryCard = makeEl("div", "openclaw-card openclaw-card-form");

        // View switch: a segmented control; the pressed key marks the view that is shown.
        const viewSwitch = makeEl("div", "openclaw-segmented openclaw-segmented-2");
        viewSwitch.setAttribute("role", "group");
        viewSwitch.setAttribute("aria-label", "View");
        const tabInv = makeEl("button", "openclaw-segment", "Inventory");
        const tabSnaps = makeEl("button", "openclaw-segment", "Snapshots");
        tabInv.setAttribute("aria-pressed", "true");
        tabSnaps.setAttribute("aria-pressed", "false");
        viewSwitch.appendChild(tabInv);
        viewSwitch.appendChild(tabSnaps);
        inventoryCard.appendChild(viewSwitch);

        // Views
        const invContent = makeEl("div", "openclaw-explorer-view");
        invContent.id = "explorer-view-inventory";
        const snapsContent = makeEl("div", "openclaw-explorer-view");
        snapsContent.id = "explorer-view-snapshots";
        snapsContent.hidden = true;

        inventoryCard.appendChild(invContent);
        inventoryCard.appendChild(snapsContent);
        page.appendChild(inventoryCard);

        // Switching Logic
        const showView = (snapshots) => {
            tabInv.setAttribute("aria-pressed", String(!snapshots));
            tabSnaps.setAttribute("aria-pressed", String(snapshots));
            invContent.hidden = snapshots;
            snapsContent.hidden = !snapshots;
        };
        tabInv.onclick = () => {
            showView(false);
        };
        tabSnaps.onclick = () => {
            showView(true);
            loadSnapshots();
        };

        // --- Inventory Content ---
        const searchInput = makeEl("input", "openclaw-input");
        searchInput.id = "explorer-search";
        searchInput.placeholder = "Search nodes or models...";
        searchInput.setAttribute("aria-label", "Search nodes or models");

        const invList = makeEl("div", "openclaw-inventory-list");

        const invStatus = makeEl("div", "openclaw-inventory-status");

        invContent.appendChild(searchInput);
        invContent.appendChild(invStatus);
        invContent.appendChild(invList);

        // --- Preflight Diagnostics card ---
        const preflightCard = makeEl("div", "openclaw-card openclaw-card-form");

        const diagHeader = makeEl("h3", "openclaw-card-title", "Preflight Diagnostics");

        const diagDesc = makeEl("p", "openclaw-card-note", "Paste workflow JSON or API prompt JSON to check for missing nodes/models compatible with this environment.");

        const jsonInput = makeEl("textarea", "openclaw-textarea openclaw-textarea-fixed openclaw-textarea-workflow");
        jsonInput.id = "explorer-workflow";
        jsonInput.placeholder = 'Paste workflow JSON here... {"3": {"class_type": ...}}';
        jsonInput.setAttribute("aria-label", "Workflow JSON");

        // Clear and Run Preflight are an equal pair, the primary at the right.
        const actionsRow = makeEl("div", "openclaw-actions-pair");

        const clearBtn = makeEl("button", "openclaw-btn", "Clear");
        clearBtn.id = "explorer-clear-btn";
        const runBtn = makeEl("button", "openclaw-btn openclaw-btn-primary", "Run Preflight");
        runBtn.id = "explorer-run-btn";

        actionsRow.appendChild(clearBtn);
        actionsRow.appendChild(runBtn);

        const resultsArea = makeEl("div", "openclaw-preflight-results");
        resultsArea.hidden = true;

        preflightCard.appendChild(diagHeader);
        preflightCard.appendChild(diagDesc);
        preflightCard.appendChild(jsonInput);
        preflightCard.appendChild(actionsRow);
        preflightCard.appendChild(resultsArea);
        page.appendChild(preflightCard);

        // The workflow well is shorter while a result is shown below it.
        const setResultsVisible = (visible) => {
            resultsArea.hidden = !visible;
            jsonInput.classList.toggle("is-compact", visible);
        };

        // --- Logic ---

        let inventoryData = null;
        let inventoryRefreshTimer = null;

        // Helper: Debounce
        function debounce(func, wait) {
            let timeout;
            return function (...args) {
                const context = this;
                clearTimeout(timeout);
                timeout = setTimeout(() => func.apply(context, args), wait);
            };
        }

        // Fetch Inventory
        async function loadInventory() {
            if (inventoryRefreshTimer) {
                clearTimeout(inventoryRefreshTimer);
                inventoryRefreshTimer = null;
            }
            invList.innerHTML = "Loading...";
            invStatus.textContent = "";
            const res = await openclawApi.getInventory();
            if (res.ok) {
                inventoryData = res.data;
                renderInventoryStatus(res.data);
                renderInventoryList(res.data, searchInput.value);
                if (res.data?.scan_state === "refreshing" || (res.data?.stale && !res.data?.last_error)) {
                    inventoryRefreshTimer = window.setTimeout(() => {
                        loadInventory().catch(() => { });
                    }, 1500);
                }
            } else {
                invStatus.textContent = "";
                invList.innerHTML = `<div class="error">Failed to load inventory: ${res.error}</div>`;
            }
        }

        function renderInventoryStatus(data) {
            if (!data) {
                invStatus.textContent = "";
                return;
            }
            const bits = [];
            if (data.scan_state === "refreshing") {
                bits.push("Refreshing inventory snapshot...");
            } else if (data.scan_state === "error") {
                bits.push("Inventory refresh failed.");
            }
            if (typeof data.snapshot_ts === "number" && Number.isFinite(data.snapshot_ts)) {
                const stamp = new Date(data.snapshot_ts * 1000);
                bits.push(`Snapshot: ${stamp.toLocaleString()}`);
            } else {
                bits.push("Snapshot: pending");
            }
            if (data.stale) {
                bits.push("State: stale");
            }
            if (data.last_error) {
                bits.push(`Last error: ${data.last_error}`);
            }
            invStatus.textContent = bits.join(" ");
        }

        // Snapshots view: one state at a time (the list, "No snapshots saved.", "Loading..." or the error banner).
        // Everything the server sends (names, descriptions, the error) is drawn as text, never as markup.
        const withLegacyTwin = (tag, classes, text = "") => makeEl(tag, buildLegacyAliasClassTokens(classes), text);

        // CRITICAL: every state REPLACES the view's only child; nothing is appended to a previous state. An appending
        // renderer draws every snapshot twice after a second press of the Snapshots key (or after Save Snapshot reloads the
        // list) and leaves "Loading..." or an old error beside the list. The view is never left with two states.
        function showSnapshotsState(node) {
            snapsContent.replaceChildren(node);
        }

        function drawSnapshotsNote(text) {
            showSnapshotsState(withLegacyTwin("div", "openclaw-snapshot-list openclaw-snapshot-note", text));
        }

        function drawSnapshotsError(error) {
            const detail = typeof error === "string" && error !== "" ? error : "Unknown error";
            const banner = withLegacyTwin("div", "openclaw-error-box");
            banner.setAttribute("role", "alert");
            banner.append(createAlertIcon(16), makeEl("span", "openclaw-error-text", `Failed to load snapshots: ${detail}`));
            showSnapshotsState(banner);
        }

        function buildSnapshotItem(snapshot) {
            const item = withLegacyTwin("li", "openclaw-snapshot-item");
            const head = withLegacyTwin("div", "openclaw-snapshot-head");
            const name = typeof snapshot.name === "string" && snapshot.name.trim() !== "" ? snapshot.name : "Untitled Snapshot";
            head.appendChild(withLegacyTwin("span", "openclaw-snapshot-name", name));
            const when = formatSnapshotTime(snapshot.timestamp);
            if (when) head.appendChild(withLegacyTwin("time", "openclaw-snapshot-time", when));
            item.appendChild(head);
            if (typeof snapshot.description === "string" && snapshot.description.trim() !== "") {
                item.appendChild(withLegacyTwin("p", "openclaw-snapshot-desc", snapshot.description));
            }
            return item;
        }

        function renderSnapshots(snapshots) {
            if (snapshots.length === 0) {
                drawSnapshotsNote("No snapshots saved.");
                return;
            }
            const list = withLegacyTwin("ul", "openclaw-snapshot-list");
            for (const snapshot of snapshots) list.appendChild(buildSnapshotItem(snapshot));
            showSnapshotsState(list);
        }

        async function loadSnapshots() {
            drawSnapshotsNote("Loading...");
            const res = await openclawApi.listCheckpoints();
            if (res.ok) {
                renderSnapshots(readSnapshotList(res.data));
            } else {
                drawSnapshotsError(res.error);
            }
        }

        function renderInventoryList(data, query = "") {
            invList.innerHTML = "";
            const q = query.toLowerCase();
            const MAX_ITEMS_PER_CAT = 100;

            // Nodes
            const nodes = data.nodes || [];
            const filteredNodes = nodes.filter(n => n.toLowerCase().includes(q));

            if (filteredNodes.length > 0) {
                invList.appendChild(makeEl("h4", "openclaw-inv-group", `Nodes (${filteredNodes.length})`));

                filteredNodes.slice(0, MAX_ITEMS_PER_CAT).forEach(n => {
                    invList.appendChild(makeEl("div", "openclaw-inv-item", n));
                });

                if (filteredNodes.length > MAX_ITEMS_PER_CAT) {
                    invList.appendChild(makeEl("div", "openclaw-inv-more", `...and ${filteredNodes.length - MAX_ITEMS_PER_CAT} more`));
                }
            }

            // Models
            const models = data.models || {};
            for (const [type, list] of Object.entries(models)) {
                const filteredVars = list.filter(m => m.toLowerCase().includes(q));
                if (filteredVars.length > 0) {
                    invList.appendChild(makeEl("h4", "openclaw-inv-group", `${type} (${filteredVars.length})`));

                    filteredVars.slice(0, MAX_ITEMS_PER_CAT).forEach(m => {
                        const row = makeEl("div", "openclaw-inv-item", m);
                        row.title = m; // tooltip
                        invList.appendChild(row);
                    });

                    if (filteredVars.length > MAX_ITEMS_PER_CAT) {
                        invList.appendChild(makeEl("div", "openclaw-inv-more", `...and ${filteredVars.length - MAX_ITEMS_PER_CAT} more`));
                    }
                }
            }
        }

        // Debounced Input
        searchInput.addEventListener("input", debounce(() => {
            if (inventoryData) renderInventoryList(inventoryData, searchInput.value);
        }, 300));

        // Preflight Action
        runBtn.onclick = async () => {
            const jsonStr = jsonInput.value.trim();
            if (!jsonStr) return;

            setResultsVisible(true);
            resultsArea.innerHTML = "Running diagnostics...";

            let workflow;
            try {
                workflow = parseJsonOrThrow(jsonStr, "Invalid JSON");
                if (workflow.prompt) workflow = workflow.prompt;
                else if (workflow.workflow) workflow = workflow.workflow;
            } catch (e) {
                resultsArea.innerHTML = `<div class="error">Invalid JSON: ${e.message}</div>`;
                return;
            }

            const res = await openclawApi.runPreflight(workflow);
            if (res.ok) {
                renderResults(res.data, workflow);
            } else {
                resultsArea.innerHTML = `<div class="error">Error: ${res.error}</div>`;
            }
        };

        clearBtn.onclick = () => {
            jsonInput.value = "";
            setResultsVisible(false);
            resultsArea.innerHTML = "";
        };

        function renderResults(report, workflow) {
            resultsArea.innerHTML = "";

            // Verdict row: a colour dot and the verdict text (no emoji), with Save Snapshot at the right.
            const headerRow = makeEl("div", "openclaw-preflight-verdict-row");

            const summaryEl = makeEl("span", `openclaw-preflight-verdict ${report.ok ? "openclaw-preflight-verdict-ok" : "openclaw-preflight-verdict-error"}`);
            const dot = makeEl("span", "openclaw-preflight-dot");
            dot.setAttribute("aria-hidden", "true");
            summaryEl.appendChild(dot);
            summaryEl.appendChild(document.createTextNode(report.ok ? "Workflow Compatible" : "Issues Detected"));

            const saveBtn = makeEl("button", "openclaw-btn", "Save Snapshot");
            saveBtn.onclick = async () => {
                const name = prompt("Snapshot Name:", "New Snapshot");
                if (name) {
                    const res = await openclawApi.createCheckpoint(name, workflow);
                    if (res.ok) {
                        showToast("Snapshot saved");
                        if (tabSnaps.getAttribute("aria-pressed") === "true") loadSnapshots();
                    } else {
                        showToast("Save failed: " + res.error, "error");
                    }
                }
            };

            headerRow.appendChild(summaryEl);
            headerRow.appendChild(saveBtn);
            resultsArea.appendChild(headerRow);

            // R90: Known Replacements
            const MISSING_NODE_REPLACEMENTS = {
                "CLIPTextEncode": "CLIPTextEncodeSDXL",
                "VAEDecode": "VAEDecodeTiled",
                "KSampler": "KSamplerAdvanced",
                // Add more common migration mappings here
            };

            if (report.summary.missing_nodes > 0) {
                const section = makeEl("div", "openclaw-preflight-section");
                section.innerHTML = `<h4>Missing Nodes (${report.summary.missing_nodes})</h4>`;
                section.firstElementChild.className = "openclaw-preflight-heading";
                const ul = makeEl("ul", "openclaw-preflight-list");
                report.missing_nodes.forEach(m => {
                    const li = makeEl("li", "", "");
                    // Safe text insertion
                    const textSpan = document.createElement("span");
                    textSpan.textContent = `${m.class_type} (x${m.count})`;
                    li.appendChild(textSpan);

                    if (MISSING_NODE_REPLACEMENTS[m.class_type]) {
                        const hint = makeEl("span", "openclaw-preflight-hint");
                        hint.innerHTML = `Try: ${MISSING_NODE_REPLACEMENTS[m.class_type]}`;
                        li.appendChild(document.createTextNode(" "));
                        li.appendChild(hint);
                    }
                    ul.appendChild(li);
                });
                section.appendChild(ul);
                resultsArea.appendChild(section);
            }

            if (report.summary.missing_models > 0) {
                const section = makeEl("div", "openclaw-preflight-section");
                section.innerHTML = `<h4>Missing Models (${report.summary.missing_models})</h4>`;
                section.firstElementChild.className = "openclaw-preflight-heading";
                const ul = makeEl("ul", "openclaw-preflight-list");
                report.missing_models.forEach(m => {
                    const li = makeEl("li", "", `${m.type}: ${m.name} (x${m.count})`);
                    ul.appendChild(li);
                });
                section.appendChild(ul);
                resultsArea.appendChild(section);
            }

            const suppressedNodeCount = Number(report.summary?.suppressed_missing_nodes || 0);
            const suppressedModelCount = Number(report.summary?.suppressed_missing_models || 0);
            const suppressedTotal = suppressedNodeCount + suppressedModelCount;
            if (suppressedTotal > 0) {
                const section = makeEl("div", "openclaw-preflight-section openclaw-preflight-suppressed");
                const heading = makeEl("h4", "openclaw-preflight-heading", `Inactive Branch Findings Suppressed (${suppressedTotal})`);
                section.appendChild(heading);
                const note = makeEl(
                    "div",
                    "openclaw-preflight-note",
                    "Muted or bypassed workflow branches are not counted as actionable missing dependencies."
                );
                section.appendChild(note);

                const ul = makeEl("ul", "openclaw-preflight-list openclaw-preflight-list-muted");
                (report.suppressed_missing_nodes || []).forEach(m => {
                    const li = makeEl(
                        "li",
                        "",
                        `${m.node_id || "unknown"}: ${m.class_type || "unknown node"}`
                    );
                    ul.appendChild(li);
                });
                (report.suppressed_missing_models || []).forEach(m => {
                    const li = makeEl(
                        "li",
                        "",
                        `${m.node_id || "unknown"}: ${m.type || "model"} ${m.name || "unknown model"}`
                    );
                    ul.appendChild(li);
                });
                section.appendChild(ul);
                resultsArea.appendChild(section);
            }
        }

        // Initial Load
        loadInventory();
    }
};
