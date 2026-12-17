import { showError, clearError, parseJsonOrThrow } from "../openclaw_utils.js";

export const VariantsTab = {
    id: "variants",
    title: "Variants",
    icon: "pi pi-copy",

    render(container) {
        container.innerHTML = `
            <div class="openclaw-panel">
                <div class="openclaw-scroll-area">
                    <h2 class="openclaw-page-title">Variants</h2>
                    <div class="openclaw-card openclaw-card-form">
                        <h3 class="openclaw-card-title">Variants Configuration</h3>

                        <div class="openclaw-error-box" style="display:none"></div>

                        <div class="openclaw-input-group">
                            <label class="openclaw-label" for="var-base-params">Base Parameters (JSON)</label>
                            <textarea id="var-base-params" class="openclaw-textarea openclaw-textarea-fixed openclaw-textarea-out">{"width": 1024, "height": 1024, "seed": 0}</textarea>
                        </div>

                        <div class="openclaw-grid-2">
                            <div class="openclaw-input-group">
                                <label class="openclaw-label" for="var-strategy">Strategy</label>
                                <select id="var-strategy" class="openclaw-select">
                                    <option value="seeds">Seed Sweep (Count)</option>
                                    <option value="cfg">CFG Scale (Range)</option>
                                </select>
                            </div>

                            <!-- Dynamic inputs based on strategy -->
                            <div id="var-opts-seeds" class="var-opts openclaw-input-group">
                                <label class="openclaw-label" for="var-seed-count">Count</label>
                                <input type="number" id="var-seed-count" class="openclaw-input" value="4" min="1" max="100">
                            </div>
                        </div>

                        <div class="openclaw-actions-end">
                            <button id="var-run-btn" class="openclaw-btn openclaw-btn-primary">Generate Variants JSON</button>
                        </div>
                    </div>

                    <div class="openclaw-card openclaw-card-form">
                        <h3 class="openclaw-card-title">Resulting List</h3>
                        <div class="openclaw-input-group">
                            <label class="openclaw-label" for="var-output">Output (List of Params)</label>
                            <textarea id="var-output" class="openclaw-textarea openclaw-textarea-fixed openclaw-textarea-list" aria-readonly="true" aria-label="Output (List of Params)" readonly></textarea>
                        </div>
                    </div>
                </div>
            </div>
        `;

        container.querySelector("#var-run-btn").onclick = () => {
            clearError(container);
            try {
                const baseStr = container.querySelector("#var-base-params").value;
                if (!baseStr.trim()) throw new Error("Base parameters required");

                const base = parseJsonOrThrow(
                    baseStr,
                    "Base parameters must be valid JSON"
                );

                const count = parseInt(container.querySelector("#var-seed-count").value) || 4;
                const variants = [];

                // Simple logic for MVP (Seed Sweep only)
                for (let i = 0; i < count; i++) {
                    const v = { ...base };
                    v.seed = (base.seed || 0) + i;
                    variants.push(v);
                }

                const output = container.querySelector("#var-output");
                output.value = JSON.stringify(variants, null, 2);
                // The well is taller once it holds the list (board 08, frame B).
                output.classList.add("is-filled");
            } catch (e) {
                showError(container, e.message);
            }
        };
    }
};
