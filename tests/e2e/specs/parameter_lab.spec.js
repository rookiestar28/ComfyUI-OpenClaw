import { test, expect } from '@playwright/test';
import { mockComfyUiCore, waitForOpenClawReady, clickTab } from '../utils/helpers.js';

const QUEUE_UNAVAILABLE_TEXT =
    "This ComfyUI frontend's queue cannot be observed; Parameter Lab runs are disabled.";

// Installs a host whose queue busy flag lives where `queueShape` says: 'legacy' on the app object,
// 'moved' on a private submission object (no app-level flag at all), or 'unknown' (no readable flag).
// The sweep endpoint answers with one run per value in `values`.
async function installQueueStateHost(page, queueShape, values) {
    await page.evaluate(async ({ shape, planValues }) => {
        const mod = await import('/web/openclaw_api.js');
        const { api } = await import('/scripts/api.js');
        const receiptMod = await import('/web/openclaw_parameter_lab_receipt.js');
        window.__labRunUpdates = [];
        window.__labQueueCalls = 0;
        window.__labSubmittedPromptIds = [];
        window.app.rootGraph = window.app.graph;
        delete window.app.processingQueue;
        delete window.app.queueSubmission;
        if (shape === 'legacy') window.app.processingQueue = false;
        if (shape === 'moved') window.app.queueSubmission = { processingQueue: false };
        window.app.queueItems = [];
        window.app.nextQueueRequestId = 1;
        window.app.graph.serialize = function () {
            const data = { nodes: [], extra: {} };
            this.onSerialize?.(data);
            return data;
        };
        window.app.queuePrompt = async function (number, batchCount = 1) {
            window.__labQueueCalls += 1;
            const requestId = this.nextQueueRequestId++;
            this.queueItems.push({ requestId, number, batchCount });
            api.dispatchCustomEvent('promptQueueing', { requestId, batchCount });
            const busyHolder = shape === 'moved' ? this.queueSubmission : this;
            if (busyHolder.processingQueue) return false;

            busyHolder.processingQueue = true;
            await Promise.resolve();
            try {
                while (this.queueItems.length) {
                    const request = this.queueItems.pop();
                    let queuedCount = 0;
                    for (let index = 0; index < request.batchCount; index += 1) {
                        for (const node of this.graph._nodes) {
                            for (const widget of node.widgets || []) {
                                widget.beforeQueued?.({ isPartialExecution: false });
                            }
                        }
                        const workflow = this.graph.serialize();
                        const marker = workflow.extra?.[receiptMod.PARAMETER_LAB_RECEIPT_KEY];
                        if (!marker?.prompt_id) throw new Error('missing receipt marker');
                        delete workflow.extra[receiptMod.PARAMETER_LAB_RECEIPT_KEY];
                        window.__labSubmittedPromptIds.push(marker.prompt_id);
                        for (const node of this.graph._nodes) {
                            for (const widget of node.widgets || []) {
                                widget.afterQueued?.({ isPartialExecution: false });
                            }
                        }
                        queuedCount += 1;
                    }
                    api.dispatchCustomEvent('promptQueued', {
                        requestId: request.requestId,
                        batchCount: queuedCount,
                        number: request.number
                    });
                }
            } finally {
                busyHolder.processingQueue = false;
            }
            return true;
        };

        const originalFetch = mod.openclawApi.fetch.bind(mod.openclawApi);
        mod.openclawApi.fetch = async (url, options = {}) => {
            const normalizedPath = String(url || '').replace(/^\/moltbot/, '/openclaw');
            if (normalizedPath.endsWith('/lab/sweep')) {
                return {
                    ok: true,
                    status: 200,
                    data: {
                        plan: {
                            experiment_id: 'exp_queue_state',
                            dimensions: [
                                { node_id: 10, widget_name: 'seed', values: planValues, strategy: 'grid' }
                            ],
                            runs: planValues.map((value) => ({ '10.seed': value }))
                        }
                    }
                };
            }
            if (normalizedPath.includes('/lab/experiments/exp_queue_state/runs/')) {
                window.__labRunUpdates.push(JSON.parse(options?.body || '{}'));
                return { ok: true, status: 200, data: {} };
            }
            return originalFetch(url, options);
        };
    }, { shape: queueShape, planValues: values });
}

async function buildSeedPlan(page, values) {
    await page.click('#lab-add-dim');
    await page.selectOption('.dim-node-select', { value: '10' });
    await page.selectOption('.dim-widget-select', { value: 'seed' });
    for (const value of values) {
        await page.fill('.dim-manual-input', String(value));
        await page.press('.dim-manual-input', 'Enter');
    }
    await page.click('#lab-generate');
    await expect(page.locator('#lab-run-all')).toBeVisible();
}

test.describe('Parameter Lab - Dynamic Dimensions', () => {
    test.beforeEach(async ({ page }) => {
        // 1. Setup mock environment
        await mockComfyUiCore(page);
        await page.goto('test-harness.html');
        await waitForOpenClawReady(page);

        // 2. Inject mock graph with nodes and widgets
        await page.evaluate(() => {
            window.app.graph = {
                _nodes: [
                    {
                        id: 10,
                        type: "KSampler",
                        title: "My Sampler",
                        widgets: [
                            { name: "seed", type: "number", value: 1234, options: {} },
                            { name: "steps", type: "number", value: 20, options: { values: [20, 30, 40] } },
                            { name: "sampler_name", type: "combo", value: "euler", options: { values: ["euler", "ddim", "uni_pc"] } },
                            {
                                name: "video_edit",
                                type: "VIDEO_EDIT",
                                value: { trim: [0, 1] },
                                options: { values: [{ trim: [0, 1] }, ["structured"]] }
                            }
                        ]
                    },
                    {
                        id: 20,
                        type: "CheckpointLoader",
                        title: "Load Model",
                        widgets: [
                            { name: "ckpt_name", type: "combo", value: "base.ckpt", options: { values: ["base.ckpt", "v2.ckpt", "xl.ckpt"] } }
                        ]
                    }
                ],
                getNodeById(id) { return this._nodes.find(n => n.id === id); },
                serialize() { return { "test_graph": true }; }
            };
        });

        // 3. Open Parameter Lab
        await clickTab(page, 'Parameter Lab');
    });

    test('can select node, widget, and add values via dropdown', async ({ page }) => {
        // Add Dimension
        await page.click('#lab-add-dim');
        await expect(page.locator('.openclaw-lab-dim-row.dynamic')).toBeVisible();

        // Select Node (KSampler id=10)
        await page.selectOption('.dim-node-select', { value: '10' });

        // Select Widget (sampler_name)
        await page.selectOption('.dim-widget-select', { value: 'sampler_name' });

        // Verify candidates are populated
        const candidates = page.locator('.dim-candidate-select option');
        await expect(candidates).toHaveCount(4); // "Add option..." + 3 values

        // Select a candidate "ddim"
        await page.selectOption('.dim-candidate-select', { value: 'ddim' });

        // Verify chip added
        await expect(page.locator('.openclaw-chip >> text=ddim')).toBeVisible();

        // Select another "uni_pc"
        await page.selectOption('.dim-candidate-select', { value: 'uni_pc' });
        await expect(page.locator('.openclaw-chip >> text=uni_pc')).toBeVisible();

        // Verify remove chip
        await page.click('.openclaw-chip:has-text("ddim") .chip-rm');
        await expect(page.locator('.openclaw-chip >> text=ddim')).not.toBeVisible();
    });

    test('can add custom manual values', async ({ page }) => {
        await page.click('#lab-add-dim');

        // Select Node (KSampler id=10)
        await page.selectOption('.dim-node-select', { value: '10' });

        // Select Widget (seed)
        await page.selectOption('.dim-widget-select', { value: 'seed' });

        // Type custom value
        await page.fill('.dim-manual-input', '9999');
        await page.press('.dim-manual-input', 'Enter');

        // Verify chip
        await expect(page.locator('.openclaw-chip >> text=9999')).toBeVisible();
    });

    test('rejects oversized manual scalar values before chip state mutation', async ({ page }) => {
        await page.click('#lab-add-dim');
        await page.selectOption('.dim-node-select', { value: '10' });
        await page.selectOption('.dim-widget-select', { value: 'seed' });

        await page.fill('.dim-manual-input', '界'.repeat(5462));
        await page.press('.dim-manual-input', 'Enter');

        await expect(page.locator('.openclaw-chip')).toHaveCount(0);
        await expect(page.locator('.openclaw-banner')).toContainText('scalar_string_too_large');
    });

    test('does not offer structured widget values as ambiguous object candidates', async ({ page }) => {
        await page.click('#lab-add-dim');
        await page.selectOption('.dim-node-select', { value: '10' });
        await page.selectOption('.dim-widget-select', { value: 'video_edit' });

        const candidates = page.locator('.dim-candidate-select option');
        await expect(candidates).toHaveCount(1);
        await expect(candidates).not.toContainText('[object Object]');
    });

    test('caps dimensions before creating ambiguous experiment state', async ({ page }) => {
        for (let index = 0; index < 9; index += 1) {
            await page.click('#lab-add-dim');
        }

        await expect(page.locator('.openclaw-lab-dim-row.dynamic')).toHaveCount(8);
        await expect(page.locator('.openclaw-banner')).toContainText('too_many_dimensions');
    });

    test('rejects an oversized serialized workflow before the API request', async ({ page }) => {
        await page.evaluate(async () => {
            const mod = await import('/web/openclaw_api.js');
            window.__labRequestCount = 0;
            const originalFetch = mod.openclawApi.fetch.bind(mod.openclawApi);
            mod.openclawApi.fetch = async (url, options = {}) => {
                const normalizedPath = String(url || '').replace(/^\/moltbot/, '/openclaw');
                if (normalizedPath.endsWith('/lab/sweep')) {
                    window.__labRequestCount += 1;
                    return { ok: false, status: 400, error: 'unexpected_request' };
                }
                return originalFetch(url, options);
            };
            window.app.graph.serialize = () => ({ payload: 'x'.repeat(4 * 1024 * 1024 + 1) });
        });

        await page.click('#lab-add-dim');
        await page.selectOption('.dim-node-select', { value: '10' });
        await page.selectOption('.dim-widget-select', { value: 'seed' });
        await page.fill('.dim-manual-input', '1');
        await page.press('.dim-manual-input', 'Enter');
        await page.click('#lab-generate');

        await expect.poll(() => page.evaluate(() => window.__labRequestCount)).toBe(0);
        await expect(page.locator('.openclaw-banner')).toContainText('workflow_too_large');
    });

    test('redacts workflow serialization failures before the API request', async ({ page }) => {
        await page.evaluate(async () => {
            const mod = await import('/web/openclaw_api.js');
            window.__labRequestCount = 0;
            const originalFetch = mod.openclawApi.fetch.bind(mod.openclawApi);
            mod.openclawApi.fetch = async (url, options = {}) => {
                const normalizedPath = String(url || '').replace(/^\/moltbot/, '/openclaw');
                if (normalizedPath.endsWith('/lab/sweep')) {
                    window.__labRequestCount += 1;
                    return { ok: false, status: 400, error: 'unexpected_request' };
                }
                return originalFetch(url, options);
            };
            window.app.graph.serialize = () => {
                throw new Error('secret=workflow-private-detail');
            };
        });

        await page.click('#lab-add-dim');
        await page.selectOption('.dim-node-select', { value: '10' });
        await page.selectOption('.dim-widget-select', { value: 'seed' });
        await page.fill('.dim-manual-input', '1');
        await page.press('.dim-manual-input', 'Enter');
        await page.click('#lab-generate');

        await expect.poll(() => page.evaluate(() => window.__labRequestCount)).toBe(0);
        await expect(page.locator('.openclaw-banner')).toContainText('invalid_payload');
        await expect(page.locator('.openclaw-banner')).not.toContainText('workflow-private-detail');
    });

    test('generates correct plan payload', async ({ page }) => {
        await page.evaluate(async () => {
            const mod = await import('/web/openclaw_api.js');
            window.__labSweepPayload = null;

            const originalFetch = mod.openclawApi.fetch.bind(mod.openclawApi);
            mod.openclawApi.fetch = async (url, options = {}) => {
                const normalizedPath = String(url || '').replace(/^\/moltbot/, '/openclaw');
                if (normalizedPath.endsWith('/lab/sweep')) {
                    window.__labSweepPayload = JSON.parse(options?.body || '{}');
                    return {
                        ok: true,
                        status: 200,
                        data: {
                            plan: {
                                runs: [],
                                experiment_id: 'exp123'
                            }
                        }
                    };
                }
                return originalFetch(url, options);
            };
        });

        // Configure dimension
        await page.click('#lab-add-dim');
        await page.selectOption('.dim-node-select', { value: '20' }); // CheckpointLoader
        await page.selectOption('.dim-widget-select', { value: 'ckpt_name' });

        // Add value "v2.ckpt" via candidate
        await page.selectOption('.dim-candidate-select', { value: 'v2.ckpt' });

        // Add value "xl.ckpt" via candidate
        await page.selectOption('.dim-candidate-select', { value: 'xl.ckpt' });

        // Click Generate
        await page.click('#lab-generate');
        await expect
            .poll(() => page.evaluate(() => (window.__labSweepPayload ? 'ready' : 'pending')))
            .toBe('ready');

        // Verify payload
        const payload = await page.evaluate(() => window.__labSweepPayload);
        expect(payload).toBeTruthy();
        expect(payload.params).toHaveLength(1);
        expect(payload.params[0]).toEqual({
            node_id: 20,
            widget_name: 'ckpt_name',
            values: ['v2.ckpt', 'xl.ckpt'],
            strategy: 'grid'
        });
    });

    test('preserves non-numeric node ids through payload generation and replay apply', async ({ page }) => {
        await page.evaluate(() => {
            window.app.graph = {
                _nodes: [
                    {
                        id: "loader-alpha",
                        type: "CheckpointLoader",
                        title: "String Loader",
                        widgets: [
                            {
                                name: "ckpt_name",
                                type: "combo",
                                value: "base.ckpt",
                                options: { values: ["base.ckpt", "xl.ckpt"] }
                            }
                        ]
                    }
                ],
                getNodeById(id) {
                    return this._nodes.find((node) => String(node.id) === String(id));
                },
                serialize() { return { "string_graph": true }; }
            };
            window.confirm = () => true;
        });

        await page.evaluate(async () => {
            const mod = await import('/web/openclaw_api.js');
            window.__labSweepPayload = null;

            const originalFetch = mod.openclawApi.fetch.bind(mod.openclawApi);
            mod.openclawApi.fetch = async (url, options = {}) => {
                const normalizedPath = String(url || '').replace(/^\/moltbot/, '/openclaw');
                if (normalizedPath.endsWith('/lab/sweep')) {
                    const payload = JSON.parse(options?.body || '{}');
                    window.__labSweepPayload = payload;
                    return {
                        ok: true,
                        status: 200,
                        data: {
                            plan: {
                                experiment_id: 'exp_string_ids',
                                dimensions: payload.params,
                                runs: [
                                    { "loader-alpha.ckpt_name": "xl.ckpt" }
                                ]
                            }
                        }
                    };
                }
                return originalFetch(url, options);
            };
        });

        await page.click('#lab-add-dim');
        await expect(page.locator('.dim-node-select option[value="loader-alpha"]')).toHaveText('[loader-alpha] String Loader');
        await page.selectOption('.dim-node-select', { value: 'loader-alpha' });
        await page.selectOption('.dim-widget-select', { value: 'ckpt_name' });
        await page.selectOption('.dim-candidate-select', { value: 'xl.ckpt' });

        await page.click('#lab-generate');
        await expect
            .poll(() => page.evaluate(() => (window.__labSweepPayload ? 'ready' : 'pending')))
            .toBe('ready');

        const payload = await page.evaluate(() => window.__labSweepPayload);
        expect(payload.params[0]).toEqual({
            node_id: 'loader-alpha',
            widget_name: 'ckpt_name',
            values: ['xl.ckpt'],
            strategy: 'grid'
        });

        await page.click('.replay-run');
        await expect
            .poll(() =>
                page.evaluate(() =>
                    window.app.graph
                        .getNodeById('loader-alpha')
                        .widgets.find((widget) => widget.name === 'ckpt_name').value
                )
            )
            .toBe('xl.ckpt');
    });

    test('supports nested subgraph nodes and promoted widget candidates', async ({ page }) => {
        await page.evaluate(() => {
            const nestedLoader = {
                id: 7,
                type: "CheckpointLoaderSimple",
                title: "Nested Loader",
                widgets: [
                    {
                        name: "ckpt_name",
                        type: "combo",
                        value: "base.ckpt",
                        options: { values: ["base.ckpt", "xl.ckpt"] }
                    }
                ]
            };
            const subgraph = {
                _nodes: [nestedLoader],
                getNodeById(id) {
                    return this._nodes.find((node) => String(node.id) === String(id));
                }
            };

            window.app.graph = {
                _nodes: [
                    {
                        id: 50,
                        type: "SubgraphNode",
                        title: "Workflow Pack",
                        widgets: [
                            {
                                name: "ckpt_name",
                                type: "combo",
                                value: "base.ckpt",
                                options: {},
                                sourceNodeId: "7",
                                sourceWidgetName: "ckpt_name"
                            }
                        ],
                        subgraph
                    }
                ],
                getNodeById(id) {
                    return this._nodes.find((node) => String(node.id) === String(id));
                },
                serialize() { return { "nested_graph": true }; }
            };
        });

        await page.click('#lab-add-dim');
        await expect(page.locator('.dim-node-select option[value="50:7"]')).toHaveText('[50:7] Workflow Pack / Nested Loader');

        await page.selectOption('.dim-node-select', { value: '50' });
        await page.selectOption('.dim-widget-select', { value: 'ckpt_name' });

        const candidates = page.locator('.dim-candidate-select option');
        await expect(candidates).toHaveCount(3);
        await page.selectOption('.dim-candidate-select', { value: 'xl.ckpt' });
        await expect(page.locator('.openclaw-chip >> text=xl.ckpt')).toBeVisible();
    });

    test('uses an authoritative receipt when the host queue API returns only boolean', async ({ page }) => {
        await page.evaluate(async () => {
            const mod = await import('/web/openclaw_api.js');
            const { api } = await import('/scripts/api.js');
            const receiptMod = await import('/web/openclaw_parameter_lab_receipt.js');
            window.__labRunUpdates = [];
            window.__labQueueCalls = 0;
            window.__labSubmittedPromptIds = [];
            window.app.rootGraph = window.app.graph;
            window.app.processingQueue = false;
            window.app.queueItems = [];
            window.app.nextQueueRequestId = 1;
            window.app.graph.serialize = function () {
                const data = { nodes: [], extra: {} };
                this.onSerialize?.(data);
                return data;
            };
            window.app.queuePrompt = async function (number, batchCount = 1) {
                window.__labQueueCalls += 1;
                const requestId = this.nextQueueRequestId++;
                this.queueItems.push({ requestId, number, batchCount });
                api.dispatchCustomEvent('promptQueueing', { requestId, batchCount });
                if (this.processingQueue) return false;

                this.processingQueue = true;
                await Promise.resolve();
                try {
                    while (this.queueItems.length) {
                        const request = this.queueItems.pop();
                        let queuedCount = 0;
                        for (let index = 0; index < request.batchCount; index += 1) {
                            for (const node of this.graph._nodes) {
                                for (const widget of node.widgets || []) {
                                    widget.beforeQueued?.({ isPartialExecution: false });
                                }
                            }
                            const workflow = this.graph.serialize();
                            const marker =
                                workflow.extra?.[receiptMod.PARAMETER_LAB_RECEIPT_KEY];
                            if (!marker?.prompt_id) throw new Error('missing receipt marker');
                            delete workflow.extra[receiptMod.PARAMETER_LAB_RECEIPT_KEY];
                            window.__labSubmittedPromptIds.push(marker.prompt_id);
                            for (const node of this.graph._nodes) {
                                for (const widget of node.widgets || []) {
                                    widget.afterQueued?.({ isPartialExecution: false });
                                }
                            }
                            queuedCount += 1;
                        }
                        api.dispatchCustomEvent('promptQueued', {
                            requestId: request.requestId,
                            batchCount: queuedCount,
                            number: request.number
                        });
                    }
                } finally {
                    this.processingQueue = false;
                }
                return true;
            };

            const originalFetch = mod.openclawApi.fetch.bind(mod.openclawApi);
            mod.openclawApi.fetch = async (url, options = {}) => {
                const normalizedPath = String(url || '').replace(/^\/moltbot/, '/openclaw');
                if (normalizedPath.endsWith('/lab/sweep')) {
                    return {
                        ok: true,
                        status: 200,
                        data: {
                            plan: {
                                experiment_id: 'exp_receipt',
                                dimensions: [
                                    {
                                        node_id: 10,
                                        widget_name: 'seed',
                                        values: [42],
                                        strategy: 'grid'
                                    }
                                ],
                                runs: [{ '10.seed': 42 }]
                            }
                        }
                    };
                }
                if (normalizedPath.includes('/lab/experiments/exp_receipt/runs/0')) {
                    window.__labRunUpdates.push(JSON.parse(options?.body || '{}'));
                    return { ok: true, status: 200, data: {} };
                }
                return originalFetch(url, options);
            };
        });

        await page.click('#lab-add-dim');
        await page.selectOption('.dim-node-select', { value: '10' });
        await page.selectOption('.dim-widget-select', { value: 'seed' });
        await page.fill('.dim-manual-input', '42');
        await page.press('.dim-manual-input', 'Enter');
        await page.click('#lab-generate');
        await expect(page.locator('#lab-run-all')).toBeVisible();
        await page.click('#lab-run-all');

        await expect.poll(() => page.evaluate(() => window.__labQueueCalls)).toBe(1);
        await expect(page.locator('.openclaw-lab-run-item .run-status')).toContainText('Queued');
        const updates = await page.evaluate(() => window.__labRunUpdates);
        expect(updates).toEqual([
            expect.objectContaining({
                status: 'queued',
                output: { prompt_id: expect.any(String) }
            })
        ]);
        const submitted = await page.evaluate(() => window.__labSubmittedPromptIds);
        expect(submitted).toHaveLength(1);
        expect(updates[0].output.prompt_id).toBe(submitted[0]);

        await page.evaluate(async (promptId) => {
            const { api } = await import('/scripts/api.js');
            api.dispatchCustomEvent('execution_start', { prompt_id: promptId });
        }, submitted[0]);
        await expect(page.locator('.openclaw-lab-run-item .run-status')).toHaveText('Running');
        await expect.poll(() => page.evaluate(() => window.__labRunUpdates)).toEqual([
            expect.objectContaining({ status: 'queued' }),
            { status: 'running' }
        ]);

        await page.evaluate(async (promptId) => {
            const { api } = await import('/scripts/api.js');
            api.dispatchCustomEvent('execution_success', {
                prompt_id: '00000000-0000-4000-8000-000000000000'
            });
            api.dispatchCustomEvent('execution_success', { prompt_id: promptId });
            api.dispatchCustomEvent('execution_error', { prompt_id: promptId });
        }, submitted[0]);
        await expect(page.locator('.openclaw-lab-run-item .run-status')).toHaveText('Completed');
        await expect.poll(() => page.evaluate(() => window.__labRunUpdates)).toEqual([
            expect.objectContaining({ status: 'queued' }),
            { status: 'running' },
            { status: 'completed' }
        ]);

        await expect(page.locator('.openclaw-banner')).toContainText(
            'All experiment runs finished.'
        );

        await page.evaluate(async () => {
            const { api } = await import('/scripts/api.js');
            const watchedEvents = new Set([
                'promptQueueing',
                'promptQueued',
                'execution_start',
                'execution_success',
                'execution_error',
                'execution_interrupted'
            ]);
            const widget = window.app.graph.getNodeById(10).widgets[0];
            const originalAddEventListener = api.addEventListener.bind(api);
            const originalRemoveEventListener = api.removeEventListener.bind(api);
            window.__labDisposeProbe = {
                listenerBalance: 0,
                originalBeforeQueued: widget.beforeQueued,
                originalAfterQueued: widget.afterQueued
            };
            api.addEventListener = (type, callback, options) => {
                if (watchedEvents.has(type)) {
                    window.__labDisposeProbe.listenerBalance += 1;
                }
                return originalAddEventListener(type, callback, options);
            };
            api.removeEventListener = (type, callback, options) => {
                if (watchedEvents.has(type)) {
                    window.__labDisposeProbe.listenerBalance -= 1;
                }
                return originalRemoveEventListener(type, callback, options);
            };
            window.app.processingQueue = false;
            window.app.queuePrompt = function (_number, batchCount = 1) {
                const requestId = this.nextQueueRequestId++;
                api.dispatchCustomEvent('promptQueueing', { requestId, batchCount });
                this.processingQueue = true;
                return new Promise(() => {});
            };
        });

        await page.click('#lab-run-all');
        await expect.poll(() => page.evaluate(() => {
            const widget = window.app.graph.getNodeById(10).widgets[0];
            const probe = window.__labDisposeProbe;
            return {
                callbacksWrapped:
                    widget.beforeQueued !== probe.originalBeforeQueued &&
                    widget.afterQueued !== probe.originalAfterQueued,
                listenerBalance: probe.listenerBalance
            };
        })).toEqual({ callbacksWrapped: true, listenerBalance: 6 });

        await clickTab(page, 'Settings');
        await expect.poll(() => page.evaluate(() => {
            const widget = window.app.graph.getNodeById(10).widgets[0];
            const probe = window.__labDisposeProbe;
            return {
                callbacksRestored:
                    widget.beforeQueued === probe.originalBeforeQueued &&
                    widget.afterQueued === probe.originalAfterQueued,
                listenerBalance: probe.listenerBalance,
                parameterPaneChildren:
                    document.querySelector('#openclaw-tab-parameter-lab')?.childElementCount
            };
        })).toEqual({
            callbacksRestored: true,
            listenerBalance: 0,
            parameterPaneChildren: 0
        });
    });

    test('queues a run on a host that keeps its busy flag on the submission object', async ({ page }) => {
        await installQueueStateHost(page, 'moved', [42]);
        await buildSeedPlan(page, [42]);
        expect(await page.evaluate(() => 'processingQueue' in window.app)).toBe(false);
        await page.click('#lab-run-all');

        await expect.poll(() => page.evaluate(() => window.__labQueueCalls)).toBe(1);
        await expect(page.locator('.openclaw-lab-run-item .run-status')).toContainText('Queued');
        const submitted = await page.evaluate(() => window.__labSubmittedPromptIds);
        expect(submitted).toHaveLength(1);
        const updates = await page.evaluate(() => window.__labRunUpdates);
        expect(updates).toEqual([
            expect.objectContaining({ status: 'queued', output: { prompt_id: submitted[0] } })
        ]);
    });

    test('stops the sweep and explains once when the host queue cannot be observed', async ({ page }) => {
        await installQueueStateHost(page, 'unknown', [42, 43]);
        await buildSeedPlan(page, [42, 43]);
        await page.click('#lab-run-all');

        await expect(page.locator('.openclaw-banner')).toContainText(QUEUE_UNAVAILABLE_TEXT);
        await expect(page.locator('.openclaw-lab-run-item .run-status')).toHaveText([
            'Queue Failed',
            'Pending'
        ]);
        expect(await page.evaluate(() => window.__labQueueCalls)).toBe(0);
        expect(await page.evaluate(() => window.__labRunUpdates)).toEqual([{ status: 'failed' }]);
    });
});


test.describe('Parameter Lab - Opaque Identities', () => {
    test.beforeEach(async ({ page }) => {
        await mockComfyUiCore(page);
        await page.goto('test-harness.html');
        await waitForOpenClawReady(page);
        await clickTab(page, 'Parameter Lab');
    });

    for (const placement of ['root', 'nested', 'shared']) {
        const nested = placement !== 'root';
        const shared = placement === 'shared';
        test(`selects, compares and replays ${placement} colon IDs`, async ({ page }) => {
            const executionId = nested ? 'pack:root:child:opaque' : 'insert:operation-1:root:node:7';
            await page.evaluate(async ({ nested, shared, executionId }) => {
                const loader = { id: nested ? 'child:opaque' : executionId, type: 'CheckpointLoaderSimple', title: 'Opaque Loader',
                    widgets: [{ name: 'ckpt_name', type: 'combo', value: 'base.ckpt', options: { values: ['base.ckpt', 'xl.ckpt'] } }] };
                const direct = { _nodes: [loader] };
                window.app.graph = { _nodes: nested ? [{ id: 'pack:root', type: 'SubgraphNode', widgets: [], subgraph: direct }] : [loader],
                    serialize: () => ({ synthetic: true }), getNodeById(id) { return this._nodes.find((node) => String(node.id) === String(id)); } };
                if (shared) window.app.graph._nodes.unshift({ id: 'earlier', type: 'SubgraphNode', widgets: [], subgraph: direct });
                window.__identityTarget = loader;
                window.confirm = () => true;
                const { openclawApi } = await import('/web/openclaw_api.js');
                const original = openclawApi.fetch.bind(openclawApi);
                openclawApi.fetch = async (url, options = {}) => {
                    if (String(url).endsWith('/lab/sweep')) {
                        const payload = JSON.parse(options.body);
                        window.__identityPayload = payload;
                        return { ok: true, data: { plan: { experiment_id: 'identity-plan', dimensions: payload.params, runs: [{ [`${executionId}.ckpt_name`]: 'xl.ckpt' }] } } };
                    }
                    return original(url, options);
                };
            }, { nested, shared, executionId });
            await page.click('#lab-add-dim');
            await expect(page.locator(`.dim-node-select option[value="${executionId}"]`)).toHaveCount(1);
            await page.selectOption('.dim-node-select', executionId);
            await expect(page.locator('.dim-widget-select option[value="ckpt_name"]')).toHaveCount(1);
            await page.selectOption('.dim-widget-select', 'ckpt_name');
            await page.selectOption('.dim-candidate-select', 'xl.ckpt');
            await page.click('#lab-generate');
            await expect(page.locator('.replay-run')).toBeVisible();
            expect(await page.evaluate(() => window.__identityPayload.params[0])).toMatchObject({ node_id: executionId, widget_name: 'ckpt_name', values: ['xl.ckpt'] });
            await page.click('.replay-run');
            await expect.poll(() => page.evaluate(() => window.__identityTarget.widgets[0].value)).toBe('xl.ckpt');
            await expect(page.locator('.openclaw-banner')).toContainText('Values applied');
            await page.click('#lab-compare-models');
            await expect(page.locator('.dim-node-select')).toHaveValue(shared ? 'earlier:child:opaque' : executionId);
            await expect(page.locator('.dim-widget-select')).toHaveValue('ckpt_name');
            if (shared) {
                await page.evaluate(async () => {
                    const { tabManager } = await import('/web/openclaw_tabs.js');
                    tabManager.tabs.find((entry) => entry.id === 'parameter-lab').showCompareWizard(window.__identityTarget);
                });
                await expect(page.locator('.openclaw-banner')).toContainText('Select a unique loader');
                await expect(page.locator('.dim-node-select')).toHaveValue('earlier:child:opaque');
            }
        });
    }

    for (const failure of ['ambiguous', 'missing', 'invalid', 'shared-collision', 'shared-alias']) {
        test(`rejects ${failure} replay before any override or direct lookup`, async ({ page }) => {
            await page.evaluate(async (failure) => {
                const make = (id) => ({ id, widgets: [{ name: 'seed', value: 1 }] });
                const control = make('control');
                const direct = make('a:b');
                const child = make('b');
                window.__identityNodes = [control, direct, child];
                window.__directLookups = 0;
                window.app.graph = { _nodes: [control, direct, { id: 'a', widgets: [], subgraph: { _nodes: [child] } }],
                    getNodeById(id) { window.__directLookups += 1; return this._nodes.find((node) => node.id === id); } };
                if (failure.startsWith('shared-')) {
                    const shared = window.app.graph._nodes[2].subgraph;
                    window.app.graph._nodes.splice(2, 0, { id: 'earlier', widgets: [], subgraph: shared });
                }
                const bad = failure === 'ambiguous' || failure === 'shared-collision' ? 'a:b.seed' : failure === 'shared-alias' ? 'b.seed' : failure === 'missing' ? 'absent.seed' : 'malformed';
                const { tabManager } = await import('/web/openclaw_tabs.js');
                const tab = tabManager.tabs.find((entry) => entry.id === 'parameter-lab');
                tab.experimentId = 'identity-reject';
                tab.plan = { dimensions: [], runs: [{ 'control.seed': 99, [bad]: 77 }] };
                // Bind the hand-built plan to the graph it targets, as generating or loading a plan does.
                // A plan without a binding is refused before any value is resolved.
                const { captureGraphBinding } = await import('/web/openclaw_graph_host.js');
                tab._graphBinding = captureGraphBinding(window.app);
                tab.renderPlan();
                window.confirm = () => true;
            }, failure);
            await page.click('.replay-run');
            await expect(page.locator('.openclaw-banner')).toContainText('Cannot apply values');
            await expect(page.locator('.openclaw-banner')).not.toContainText('Values applied');
            expect(await page.evaluate(() => window.__identityNodes.map((node) => node.widgets[0].value))).toEqual([1, 1, 1]);
            expect(await page.evaluate(() => window.__directLookups)).toBe(0);
        });
    }
});

test.describe('Parameter Lab - Workflow Binding', () => {
    const SWITCH_MESSAGE = 'The workflow changed. Return to the original workflow or rebuild the plan.';

    // A host either keeps one graph object per workflow (the active object is replaced) or
    // reconfigures one shared graph object with the other workflow (only its id and nodes change).
    for (const model of ['per-workflow', 'shared-graph']) {
        test.describe(`${model} host`, () => {
            test.beforeEach(async ({ page }) => {
                await mockComfyUiCore(page);
                await page.goto('test-harness.html');
                await waitForOpenClawReady(page);

                await page.evaluate(async (hostModel) => {
                    const mod = await import('/web/openclaw_api.js');
                    const { api } = await import('/scripts/api.js');
                    const receiptMod = await import('/web/openclaw_parameter_lab_receipt.js');

                    const makeNodes = (seed) => [
                        {
                            id: 10,
                            type: 'KSampler',
                            title: 'Sampler',
                            widgets: [{ name: 'seed', type: 'number', value: seed, options: {} }]
                        }
                    ];
                    const makeGraph = (id, seed) => ({
                        id,
                        _nodes: makeNodes(seed),
                        getNodeById(nodeId) { return this._nodes.find((node) => node.id === nodeId); },
                        serialize() {
                            const data = { nodes: [], extra: {} };
                            this.onSerialize?.(data);
                            return data;
                        }
                    });

                    const first = makeGraph('workflow-a', 100);
                    const second = makeGraph('workflow-b', 200);
                    const shared = makeGraph('workflow-a', 100);
                    shared._nodes = first._nodes;
                    const definitions = { first: { id: 'workflow-a', nodes: first._nodes }, second: { id: 'workflow-b', nodes: second._nodes } };
                    const state = {
                        model: hostModel,
                        first,
                        second,
                        shared,
                        definitions,
                        queueCalls: 0,
                        runUpdates: [],
                        sweepRequests: 0,
                        switchAfterFirstQueue: false,
                        switchDuringPlanRequest: false,
                        activate(which) {
                            if (hostModel === 'per-workflow') {
                                const next = which === 'first' ? first : second;
                                window.app.graph = next;
                                window.app.rootGraph = next;
                                return;
                            }
                            shared.id = definitions[which].id;
                            shared._nodes = definitions[which].nodes;
                            window.app.graph = shared;
                            window.app.rootGraph = shared;
                        },
                        seedOf(which) { return definitions[which].nodes[0].widgets[0].value; }
                    };
                    window.__wf = state;
                    state.activate('first');

                    window.app.processingQueue = false;
                    window.app.queueItems = [];
                    window.app.nextQueueRequestId = 1;
                    window.app.queuePrompt = async function (number, batchCount = 1) {
                        state.queueCalls += 1;
                        const requestId = this.nextQueueRequestId++;
                        this.queueItems.push({ requestId, number, batchCount });
                        api.dispatchCustomEvent('promptQueueing', { requestId, batchCount });
                        if (this.processingQueue) return false;

                        this.processingQueue = true;
                        await Promise.resolve();
                        try {
                            while (this.queueItems.length) {
                                const request = this.queueItems.pop();
                                let queuedCount = 0;
                                for (let index = 0; index < request.batchCount; index += 1) {
                                    const active = this.rootGraph ?? this.graph;
                                    for (const node of active._nodes) {
                                        for (const widget of node.widgets || []) {
                                            widget.beforeQueued?.({ isPartialExecution: false });
                                        }
                                    }
                                    const workflow = active.serialize();
                                    const marker = workflow.extra?.[receiptMod.PARAMETER_LAB_RECEIPT_KEY];
                                    if (!marker?.prompt_id) throw new Error('missing receipt marker');
                                    for (const node of active._nodes) {
                                        for (const widget of node.widgets || []) {
                                            widget.afterQueued?.({ isPartialExecution: false });
                                        }
                                    }
                                    queuedCount += 1;
                                }
                                api.dispatchCustomEvent('promptQueued', {
                                    requestId: request.requestId,
                                    batchCount: queuedCount,
                                    number: request.number
                                });
                            }
                        } finally {
                            this.processingQueue = false;
                        }
                        if (state.switchAfterFirstQueue) {
                            state.switchAfterFirstQueue = false;
                            state.activate('second');
                        }
                        return true;
                    };

                    const originalFetch = mod.openclawApi.fetch.bind(mod.openclawApi);
                    mod.openclawApi.fetch = async (url, options = {}) => {
                        const normalizedPath = String(url || '').replace(/^\/moltbot/, '/openclaw');
                        if (normalizedPath.endsWith('/lab/sweep')) {
                            state.sweepRequests += 1;
                            if (state.switchDuringPlanRequest) state.activate('second');
                            return {
                                ok: true,
                                status: 200,
                                data: {
                                    plan: {
                                        experiment_id: 'exp_binding',
                                        dimensions: [{ node_id: 10, widget_name: 'seed', values: [111, 222], strategy: 'grid' }],
                                        runs: [{ '10.seed': 111 }, { '10.seed': 222 }]
                                    }
                                }
                            };
                        }
                        if (normalizedPath.includes('/lab/experiments/exp_binding/runs/')) {
                            state.runUpdates.push({
                                path: normalizedPath.split('/runs/')[1],
                                body: JSON.parse(options?.body || '{}')
                            });
                            return { ok: true, status: 200, data: {} };
                        }
                        return originalFetch(url, options);
                    };
                    window.confirm = () => true;
                }, model);

                await clickTab(page, 'Parameter Lab');
            });

            async function buildPlan(page) {
                await page.click('#lab-add-dim');
                await page.selectOption('.dim-node-select', { value: '10' });
                await page.selectOption('.dim-widget-select', { value: 'seed' });
                await page.fill('.dim-manual-input', '111');
                await page.press('.dim-manual-input', 'Enter');
                await page.click('#lab-generate');
                await expect(page.locator('#lab-run-all')).toBeVisible();
            }

            test('stops a sweep that loses its workflow without writing to or queueing the other one', async ({ page }) => {
                await buildPlan(page);
                await page.evaluate(() => { window.__wf.switchAfterFirstQueue = true; });
                await page.click('#lab-run-all');

                await expect(page.locator('.openclaw-banner')).toContainText(SWITCH_MESSAGE);
                const observed = await page.evaluate(() => ({
                    queueCalls: window.__wf.queueCalls,
                    firstSeed: window.__wf.seedOf('first'),
                    secondSeed: window.__wf.seedOf('second'),
                    updates: window.__wf.runUpdates
                }));
                expect(observed.queueCalls).toBe(1);
                expect(observed.firstSeed).toBe(111);
                expect(observed.secondSeed).toBe(200);
                expect(observed.updates).toEqual([
                    expect.objectContaining({ path: '0', body: expect.objectContaining({ status: 'queued' }) }),
                    { path: '1', body: { status: 'failed' } }
                ]);
                await expect(page.locator('.openclaw-lab-run-item .run-status').nth(1)).toHaveText('Workflow changed');
            });

            test('refuses a replay after a workflow switch and allows it again after returning', async ({ page }) => {
                await buildPlan(page);
                await page.evaluate(() => window.__wf.activate('second'));
                await page.locator('.replay-run').first().click();

                await expect(page.locator('.openclaw-banner')).toContainText(SWITCH_MESSAGE);
                expect(await page.evaluate(() => [window.__wf.seedOf('first'), window.__wf.seedOf('second')])).toEqual([100, 200]);

                // The banner manager keeps an error banner on screen over a later non-error one, so the
                // workflow-changed error is dismissed first, as a user would. It also expires on its own
                // after a few seconds, hence the optional close.
                await page.evaluate(() => document.querySelector('.openclaw-banner-close')?.click());
                await expect(page.locator('.openclaw-banner')).toHaveCount(0);

                await page.evaluate(() => window.__wf.activate('first'));
                await page.locator('.replay-run').first().click();
                await expect(page.locator('.openclaw-banner')).toContainText('Values applied to nodes.');
                expect(await page.evaluate(() => [window.__wf.seedOf('first'), window.__wf.seedOf('second')])).toEqual([111, 200]);
            });

            test('discards a plan whose generation was interrupted by a workflow switch', async ({ page }) => {
                await page.evaluate(() => { window.__wf.switchDuringPlanRequest = true; });
                await page.click('#lab-add-dim');
                await page.selectOption('.dim-node-select', { value: '10' });
                await page.selectOption('.dim-widget-select', { value: 'seed' });
                await page.fill('.dim-manual-input', '111');
                await page.press('.dim-manual-input', 'Enter');
                await page.click('#lab-generate');

                await expect(page.locator('.openclaw-banner')).toContainText('The workflow changed while the plan was being built.');
                await expect(page.locator('#lab-run-all')).toHaveCount(0);
                expect(await page.evaluate(() => window.__wf.sweepRequests)).toBe(1);
            });
        });
    }
});
