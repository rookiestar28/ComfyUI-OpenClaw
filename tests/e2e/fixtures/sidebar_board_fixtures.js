/**
 * Board-conformance fixtures for the sidebar pages that have a design board (Settings, Job Monitor,
 * Planner, Approvals, PNG Info, the title bar with its tab track, and Alerts).
 *
 * Every value here is invented and public-safe: no host data, paths, user names or tokens. The sample
 * content mirrors what the boards draw, so a product capture and its board compare like for like.
 * Routes are served through Playwright mocks; health and capabilities go through the board harness
 * page (`test-board-harness.html`), which reads `window.__openclawBoardFixture`.
 *
 * IMPORTANT: this module is test-only and must stay free of product logic. It never changes `web/`.
 */
import { mockComfyUiCore, waitForOpenClawReady, clickTab } from '../utils/helpers.js';

export const BOARD_FIXTURE_PAGES = Object.freeze({
  settings: { tab: 'Settings', board: '05' },
  // The board names this page "Job Monitor"; the product's tab key is titled "Jobs" (web/tabs/job_monitor_tab.js).
  jobs: { tab: 'Jobs', board: '06 right' },
  planner: { tab: 'Planner', board: '04 rest' },
  'planner-running': { tab: 'Planner', board: '04 running' },
  approvals: { tab: 'Approvals', board: '06 left' },
  'png-info': { tab: 'PNG Info', board: '03 frame A' },
  alerts: { tab: 'Settings', board: '03 frame B' },
  // CP0b (boards 07-13). One fixture per board frame; the capture tool reaches each frame's state.
  refiner: { tab: 'Refiner', board: '07 frame A' },
  'refiner-running': { tab: 'Refiner', board: '07 frame B' },
  variants: { tab: 'Variants', board: '08 frame A' },
  'variants-output': { tab: 'Variants', board: '08 frame B' },
  library: { tab: 'Library', board: '09 frame A' },
  'library-edit': { tab: 'Library', board: '09 frame B' },
  'library-packs': { tab: 'Library', board: '09 frame C' },
  // The Inventory snapshot time is shown with toLocaleString(), so these two fixtures pin the browser
  // context's locale and time zone (the capture tool reads `context`); the spec sets them the same way.
  explorer: { tab: 'Explorer', board: '10 frame A', context: { locale: 'en-US', timezoneId: 'UTC' } },
  'explorer-preflight': { tab: 'Explorer', board: '10 frame B', context: { locale: 'en-US', timezoneId: 'UTC' } },
  packs: { tab: 'Packs', board: '11 frame A' },
  'packs-importing': { tab: 'Packs', board: '11 frame B' },
  // Board 12 is one page state drawn as two frames; frame B differs only by the scroll position.
  'model-manager': { tab: 'Model Manager', board: '12 frame A' },
  'model-manager-tasks': { tab: 'Model Manager', board: '12 frame B' },
  // Board 13: frame A is a built plan (two dimensions, four runs); frame B is the same plan after
  // "Run Experiment" on a host whose queue state cannot be observed (the mock app has no busy flag).
  'parameter-lab': { tab: 'Parameter Lab', board: '13 frame A' },
  'parameter-lab-queue': { tab: 'Parameter Lab', board: '13 frame B' },
});

const NOTIFICATION_STORAGE_KEY = 'openclaw_notifications';
const JOB_STORAGE_KEY = 'openclaw-job-monitor-jobs';

const HEALTH = Object.freeze({
  ok: true,
  pack: { name: 'ComfyUI-OpenClaw', version: '1.3.6' },
  uptime_sec: 3612,
  config: { llm_key_configured: true, llm_key_required: true },
  control_plane: { mode: 'local' },
  stats: {},
});

const CAPABILITIES = Object.freeze({
  api_version: 1,
  pack: { name: 'ComfyUI-OpenClaw', version: '1.3.6' },
  features: {
    assist_planner: true,
    assist_refiner: true,
    presets: true,
    approvals: true,
    scheduler: true,
    explorer: true,
    preflight: true,
    checkpoints: true,
    packs: true,
    model_manager: true,
    png_info: true,
  },
});

const MODEL_NAMES = Object.freeze(
  Array.from({ length: 24 }, (_, index) => `sample-model-${String(index + 1).padStart(2, '0')}`),
);

// Board 06 sample jobs. "pending" is the product's word for an unfinished job; the board draws
// "running". The product word stays (board note: the status words stay as they are), and the capture
// packet lists this as a kept difference.
const JOB_OUTPUT = (name) => ({
  filename: name,
  subfolder: '',
  type: 'output',
  media_type: 'images',
  view_url: `/view?filename=${name}&type=output&subfolder=`,
});
const SAMPLE_JOBS = Object.freeze([
  {
    promptId: '3f2a9c41d07e4b58a1c2f9e6',
    traceId: null,
    timeline: [],
    status: 'completed',
    outputs: [JOB_OUTPUT('sample_a.png'), JOB_OUTPUT('sample_b.png'), JOB_OUTPUT('sample_c.png')],
    addedAt: 1_780_000_003_000,
  },
  { promptId: '8d0e17b2c95f4a03b6d1e7a4', traceId: null, timeline: [], status: 'pending', outputs: [], addedAt: 1_780_000_002_000 },
  { promptId: 'c71b04e9aa3d4f62918b5c30', traceId: null, timeline: [], status: 'error', outputs: [], addedAt: 1_780_000_001_000 },
]);

const SAMPLE_APPROVALS = Object.freeze([
  {
    approval_id: 'apr_7c21e0',
    template_id: 'portrait_sdxl',
    status: 'pending',
    requested_at: '2026-12-14T15:02:00',
    source: 'discord',
    inputs: { prompt: 'portrait', seed: 7, steps: 30 },
  },
  {
    approval_id: 'apr_41b9fa',
    template_id: 'batch_upscale',
    status: 'pending',
    requested_at: '2026-12-14T14:47:00',
    source: 'telegram',
    inputs: { image: 'sample.png', scale: 2 },
  },
]);

const SAMPLE_NOTIFICATIONS = Object.freeze([
  {
    id: 'sample-note-1',
    source: 'system',
    severity: 'warning',
    message: 'Some backend routes are unavailable.',
    dedupe_key: 'system:warning:routes',
    // Board 03 frame B lists this note first; the panel sorts by updated_at, newest first.
    created_at: '2026-12-14T15:06:00.000Z',
    updated_at: '2026-12-14T15:06:00.000Z',
    count: 1,
  },
  {
    id: 'sample-note-2',
    source: 'llm',
    severity: 'error',
    message: 'LLM connection failed: Test Connection returned an error.',
    dedupe_key: 'llm:error:connection',
    created_at: '2026-12-14T15:05:00.000Z',
    updated_at: '2026-12-14T15:05:00.000Z',
    count: 1,
  },
]);

const SAMPLE_PLAN = Object.freeze({
  ok: true,
  positive:
    'portrait of a woman, soft studio lighting, light blue background, black long curly hair, red lips, film grain, 85mm, shallow depth of field',
  negative: 'lowres, bad anatomy, bad hands, worst quality, monochrome',
  params: { steps: 30, cfg: 7, sampler: 'dpmpp_2m', scheduler: 'karras', width: 832, height: 1216 },
});

// Board 07 sample content (Refiner). The request body the page sends is not inspected here.
const SAMPLE_REFINEMENT = Object.freeze({
  ok: true,
  refined_positive:
    'portrait of a woman, warm golden-hour studio lighting, detailed natural hands, light blue background, black long curly hair, red lips, film grain, 85mm',
  refined_negative: 'lowres, bad anatomy, bad hands, extra fingers, worst quality',
  rationale:
    'Warmer key light fixes the cool cast; an explicit hand descriptor and a stronger negative reduce malformed fingers.',
});

export const SAMPLE_REFINER_FORM = Object.freeze({
  fileName: 'portrait_0412.png',
  positive:
    'portrait of a woman, soft studio lighting, light blue background, black long curly hair, red lips, film grain, 85mm',
  negative: 'lowres, bad anatomy, bad hands, worst quality',
  issue: 'The hands look wrong. Make the lighting warmer.',
});

// Board 09 sample content (Library). Names, versions and authors are invented.
const SAMPLE_PRESETS = Object.freeze([
  {
    id: 'preset_portrait_base',
    name: 'Portrait base',
    category: 'prompt',
    content: { positive: 'portrait of a woman, soft studio lighting', negative: 'lowres, bad anatomy, bad hands' },
  },
  {
    id: 'preset_sdxl_832',
    name: 'SDXL 832 \u00d7 1216',
    category: 'params',
    content: { params: { width: 832, height: 1216, steps: 30, cfg: 7 } },
  },
  { id: 'preset_studio_notes', name: 'Studio notes', category: 'general', content: { note: 'studio notes' } },
]);

const SAMPLE_PACKS = Object.freeze([
  {
    name: 'anime-styles',
    version: '1.2.0',
    type: 'preset',
    author: 'rookie',
    description: 'Prompt presets for cel-shaded anime portraits.',
  },
  {
    name: 'sdxl-portrait-flow',
    version: '0.4.1',
    type: 'template',
    author: 'studio-team',
    description: 'Workflow template for SDXL portraits with a refiner pass.',
  },
]);

// Board 11 lists a third pack that has neither a description nor an author (the page's fallbacks).
export const SAMPLE_PACKS_PAGE = Object.freeze([...SAMPLE_PACKS, { name: 'night-city', version: '2.0.0', type: 'profile' }]);

// Board 10 sample content (Explorer). 1284 node names and 12 checkpoint names, all invented; the first
// entries are the ones the board lists. The Snapshots list is not drawn and not faked.
const INVENTORY_FIRST_NODES = ['CheckpointLoaderSimple', 'CLIPTextEncode', 'KSampler', 'KSamplerAdvanced', 'VAEDecode'];
const SAMPLE_INVENTORY = Object.freeze({
  ok: true,
  scan_state: 'idle',
  stale: false,
  snapshot_ts: Date.UTC(2026, 11, 15, 20, 41, 7) / 1000,
  nodes: [
    ...INVENTORY_FIRST_NODES,
    ...Array.from({ length: 1284 - INVENTORY_FIRST_NODES.length }, (_, index) => `SampleNode${String(index + 1).padStart(4, '0')}`),
  ],
  models: {
    checkpoints: [
      'juggernautXL_v9.safetensors',
      'sd_xl_base_1.0.safetensors',
      ...Array.from({ length: 10 }, (_, index) => `sample-checkpoint-${String(index + 1).padStart(2, '0')}.safetensors`),
    ],
  },
});

export const SAMPLE_PREFLIGHT_INPUT = '{"3": {"class_type": "KSampler", "inputs": {"seed": 1284503371, "steps": 30}}}';

const SAMPLE_PREFLIGHT_REPORT = Object.freeze({
  ok: false,
  summary: { missing_nodes: 2, missing_models: 1, suppressed_missing_nodes: 1, suppressed_missing_models: 0 },
  missing_nodes: [
    { class_type: 'IPAdapterAdvanced', count: 1 },
    { class_type: 'CLIPTextEncode', count: 2 },
  ],
  missing_models: [{ type: 'checkpoints', name: 'realvisxl_v4.safetensors', count: 1 }],
  suppressed_missing_nodes: [{ node_id: '12', class_type: 'UpscaleModelLoader' }],
  suppressed_missing_models: [],
});

// Board 12 sample content (Model Manager). Hashes and URLs are invented placeholders on documentation hosts.
const SAMPLE_SHA256 = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const SAMPLE_MODEL_ITEMS = Object.freeze([
  {
    id: 'juggernaut-xl-v9',
    name: 'Juggernaut XL v9',
    model_type: 'checkpoint',
    source: 'civitai',
    download_url: 'https://civitai.com/api/download/models/456194',
    sha256: SAMPLE_SHA256,
    provenance: { publisher: 'sample-publisher', license: 'sample-license', source_url: 'https://civitai.com/models/456194' },
    tags: ['sdxl', 'photoreal'],
    installed: false,
  },
  {
    id: 'sdxl-vae-fp16',
    name: 'SDXL VAE',
    model_type: 'vae',
    source: 'huggingface',
    download_url: 'https://huggingface.co/madebyollin/sdxl-vae-fp16-fix/resolve/main/sdxl.vae.safetensors',
    sha256: SAMPLE_SHA256,
    provenance: { publisher: 'sample-publisher', license: 'sample-license', source_url: 'https://huggingface.co/madebyollin' },
    installed: true,
  },
  { id: 'detail-tweaker', name: 'Detail Tweaker LoRA', model_type: 'lora', source: 'civitai', installed: false },
]);

const SAMPLE_DOWNLOAD_TASKS = Object.freeze([
  {
    task_id: 'dl_7c21e0',
    name: 'Juggernaut XL v9',
    state: 'running',
    progress: 0.42,
    bytes_downloaded: 2894069760,
    total_bytes: 6938041600,
    created_at: 1765800300,
    change_seq: 3,
  },
  {
    task_id: 'dl_41b9fa',
    name: '4x UltraSharp',
    state: 'completed',
    progress: 1,
    bytes_downloaded: 66961958,
    total_bytes: 66961958,
    imported: false,
    created_at: 1765800200,
    change_seq: 2,
  },
  {
    task_id: 'dl_c71b04',
    name: 'realvisxl-v4',
    state: 'failed',
    progress: 0.08,
    bytes_downloaded: 528482304,
    total_bytes: 0,
    error: 'sha256_mismatch',
    created_at: 1765800100,
    change_seq: 1,
  },
]);

const SAMPLE_INSTALLATIONS = Object.freeze([
  {
    name: 'SDXL VAE',
    model_id: 'sdxl-vae-fp16',
    model_type: 'vae',
    installation_path: 'models/vae/sdxl.vae.safetensors',
  },
  {
    name: '4x UltraSharp',
    model_id: '4x-ultrasharp',
    model_type: 'upscale_models',
    installation_path: 'models/upscale_models/4x-UltraSharp.pth',
  },
]);

// Board 13 sample content (Parameter Lab): a two-node canvas graph and the sweep plan the server returns
// for the dimensions the board shows (checkpoint x cfg, 2 x 2 runs).
export const SAMPLE_LAB_CHECKPOINTS = Object.freeze(['juggernautXL_v9.safetensors', 'sd_xl_base_1.0.safetensors']);
export const SAMPLE_LAB_CFG_VALUES = Object.freeze([5, 7]);

const SAMPLE_LAB_PLAN = Object.freeze({
  experiment_id: '7f3a9c21d4e5',
  dimensions: [
    { node_id: 4, widget_name: 'ckpt_name', values: SAMPLE_LAB_CHECKPOINTS, strategy: 'grid' },
    { node_id: 3, widget_name: 'cfg', values: SAMPLE_LAB_CFG_VALUES, strategy: 'grid' },
  ],
  runs: SAMPLE_LAB_CHECKPOINTS.flatMap((checkpoint) =>
    SAMPLE_LAB_CFG_VALUES.map((cfg) => ({ '4.ckpt_name': checkpoint, '3.cfg': cfg })),
  ),
});

/**
 * Installs the canvas graph Parameter Lab reads (`app.graph`). The board harness app has no queue busy
 * flag, so a run on it ends the way a host with an unobservable queue does (board 13 frame B).
 */
export async function installParameterLabHost(page) {
  await page.evaluate(
    ({ checkpoints }) => {
      const graph = {
        id: 'board-graph',
        _nodes: [
          {
            id: 4,
            type: 'CheckpointLoaderSimple',
            title: 'Load Checkpoint',
            widgets: [{ name: 'ckpt_name', type: 'combo', value: checkpoints[0], options: { values: checkpoints } }],
          },
          {
            id: 3,
            type: 'KSampler',
            title: 'KSampler',
            widgets: [{ name: 'cfg', type: 'number', value: 7, options: {} }],
          },
        ],
        getNodeById(id) {
          return this._nodes.find((node) => node.id === id);
        },
        serialize() {
          return { nodes: this._nodes.map((node) => ({ id: node.id, type: node.type })), extra: {} };
        },
      };
      window.app.graph = graph;
      window.app.rootGraph = graph;
      // The receipt coordinator refuses a host without a queue entry point. It has no busy flag, so a run
      // stops at "queue state unavailable" before this is ever called.
      window.app.queuePrompt = async () => true;
    },
    { checkpoints: [...SAMPLE_LAB_CHECKPOINTS] },
  );
}

/**
 * Builds the board 13 plan through the page's own controls: the checkpoint dimension (both checkpoints
 * from the candidate list) and the cfg dimension (5 and 7 typed in), then "Generate Plan". Shared by the
 * fixture spec and the capture tool so both reach the same state.
 */
export async function buildParameterLabPlan(page) {
  await page.locator('#lab-add-dim').click();
  const first = page.locator('.openclaw-lab-dim-row.dynamic').nth(0);
  await first.locator('.dim-node-select').selectOption({ value: '4' });
  await first.locator('.dim-widget-select').selectOption({ value: 'ckpt_name' });
  for (const checkpoint of SAMPLE_LAB_CHECKPOINTS) {
    await page.locator('.openclaw-lab-dim-row.dynamic').nth(0).locator('.dim-candidate-select').selectOption({ value: checkpoint });
  }
  await page.locator('#lab-add-dim').click();
  const second = page.locator('.openclaw-lab-dim-row.dynamic').nth(1);
  await second.locator('.dim-node-select').selectOption({ value: '3' });
  await second.locator('.dim-widget-select').selectOption({ value: 'cfg' });
  for (const value of SAMPLE_LAB_CFG_VALUES) {
    const input = page.locator('.openclaw-lab-dim-row.dynamic').nth(1).locator('.dim-manual-input');
    await input.fill(String(value));
    await input.press('Enter');
  }
  await page.locator('#lab-generate').click();
  await page.locator('#lab-run-all').waitFor({ state: 'visible' });
  await settleTransitions(page);
}

/**
 * Waits until the page's running CSS transitions have finished, so that a style read right after a click sees the end state.
 * GUARD: the action keys, rings and faces change through transitions; a computed-style read taken while one is running returns
 * an intermediate colour or a ring that has not left the previous key, and fails only on a slow runner. Two frames first, so a
 * transition that starts on the next style recalculation is already registered. Only CSSTransition objects are awaited: an
 * infinite animation, such as the running spinner, never finishes and must not be waited for.
 */
export async function settleTransitions(page) {
  await page.evaluate(async () => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
    await frame();
    await frame();
    const running = document.getAnimations().filter((animation) => animation instanceof CSSTransition);
    await Promise.all(running.map((animation) => animation.finished.catch(() => null)));
  });
}

// A 24x24 synthetic gradient PNG for the Refiner "Source Image" preview thumbnail (generated, no real content).
export const SAMPLE_REFINER_IMAGE_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAIAAABvFaqvAAAFcklEQVR42gXBh4qkygIAUD9MEUXKVBRlKopSKcN1xXUcR2ybDnQrHehAByYws8u971/fOYII/pFAIYNfCihVUGngNwC1Dl5M8GqDFoI3BDoMegfMPDAEYE7AgoIlA6sQrGOw4WCbgDEDkyAahWT8ko1SMSrV+K0ZNTBedOPVNFrbeINGh4weGzPHGDxjHhgLYiypsWLGOjQ2sbHlxpgYU2bsBNH6JVmlbFWK9Vu1as16AdarbrWm9WZbHbR6ZM2wNTjW3LMWgbUk1opaa2ZtQmsbWyO3psTaZdZeEGEpwUqGvxVYq/BFg68Atjp8M2Fnwx7CGYIDhnMHLjy4DOCKwDWFGwa3IRxjOHG4S+A+gwdBRJWEfsuoVtCLil411AL0pqPORL2NZhANCM0xWjho6aFVgNYEbSjaMjSGaIrRjqN9gg4ZOgoi/i3hWsYvCn5VcavhN4A7Hfcmntl4gHiO8ALjpYNXHl4HeEPwluKR4SnEuxjvOT4k+JjhkyC6teS+yO6r4raq+6a5HXB73Z2Z7mC7c+gukLvE7spx1567CdwtcUfqTszdhe4+dg/cPSbuKXPPgui/SP6r7LeK/6b6neb3wJ/p/mD6c9tfQH+J/BX2146/8fxt4I/En6i/Y/4+9A+xf+T+KfHPmX8RRPIqkVYmbwrpVNJrZAbIoJO5SRY2WUKyQmSNycYhW4+MAZkI2VGyZ+QQkmNMTpycE3LJyFUQaSvRN5l2Cu1VOtPoAOhcpwuTLm26gnSN6AbTrUNHj04B3RG6p/TA6DGkp5ieOb0k9JrRmyCyN4l1MusVNlPZoLE5YAudLU22stkasg1iW8xGh00e2wVsT9iBsiNjp5CdY3bh7JqwW8bughh1UtTL0UyJBjWaa9ECREs9WpnR2o42MNqiaMTR5EQ7L9oH0YFERxqdWHQOo0scXXl0S6J7Fj0EkfcSn8l8UPhc5QuNLwFf6Xxt8o3Nt5CPiE+Y7xy+9/gh4EfCT5SfGb+E/BrzG+f3hD8y/hTEdCalg5zOlXShpkstXYF0racbM93a6QjTCaU7nO6d9OClxyA9kfRM0wtLr2F6i9M7Tx9J+szSd0HMBymfy/lCyZdqvtLyNcg3er4189HOJ5jvUL7H+cHJj15+CvIzyS80v7L8Fub3OH/w/Jnk71n+IYjFXCoWcrFUipVarLViA4qtXoxmMdnFDhZ7VBxwcXSKk1ecg+JCiistbqy4h8UjLp68eE+Kj6z4FMRyIZVLuVwp5VotN1q5BeWol5NZ7uxyD8sDKo+4PDnl2SsvQXkl5Y2Wd1Y+wvIZl++8/EjKz6z8EsRqKVUruVor1Uattlo1gmrSq51Z7e3qAKsjqk64OjvVxauuQXUj1Z1WD1Y9w+o9rj549ZlUX1n1LYj1SqrXcr1R6q1aj1o9gXqn13uzPtj1EdYnVJ9xfXHqq1ffgvpO6getn6x+D+uPuP7k9VdSf2f1jyA2a6nZyM1WaUa1mbRmB5q93hzM5mg3J9icUXPBzdVpbl5zD5oHaZ60eWfNR9h8xs0Xb76T5idr/ghiu5HardyOSjup7U5r96A96O3RbE92e4btBbVX3N6c9u61j6B9kvadth+s/Qzbr7j95u1P0v7J2r+C2G2lbpS7Sel2arfXugPojnp3Mruz3V1gd0XdDXd3p3t43TPo3kn3QbtP1n2F3Xfc/fDuT9L9zbp/BbEfpX6S+53S79X+oPVH0J/0/mz2F7u/wv6G+jvuH07/9Pr3oP8g/Sftv1j/HfY/cf+H93+T/t+s/08Qh0kadvKwV4aDOhy14QSGsz5czOFqDzc43NHwwMPTGd694SMYPsnwRYdvNvyEw594+MuHf5Phv2z43/8Byw+kt/PHjfUAAAAASUVORK5CYII=';

const SAMPLE_PNG_INFO = Object.freeze({
  ok: true,
  source: 'a1111',
  info: 'A1111 metadata detected.',
  parameters: {
    positive_prompt:
      '(masterpiece), best quality, (ultra detail:1.2), 1girl, light blue background, (black long curly hair:1.1), red lips, soft studio lighting, shallow depth of field, 85mm, film grain',
    negative_prompt: 'ng_deepnegative_v1_75t, (badhandv4:1.2), (worst quality:2), lowres, bad anatomy, bad hands',
    Steps: '30',
    Sampler: 'DPM++ 2M Karras',
    'CFG scale': '7',
    Seed: '1284503371',
    Size: '832x1216',
  },
  items: { prompt: { 1: { class_type: 'KSampler' } }, workflow: { nodes: [{ id: 1, type: 'KSampler' }] } },
});

// A 1x1 transparent PNG, enough for the PNG Info drop zone to accept a file.
export const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j0kQAAAAASUVORK5CYII=';

function normalizeApiPath(pathname) {
  const stripped = pathname.startsWith('/api/') ? pathname.slice(4) : pathname;
  return stripped.replace(/\/+$/, '');
}

function matchesApiPath(pathname, suffix) {
  const path = normalizeApiPath(pathname);
  return path === `/openclaw${suffix}` || path === `/moltbot${suffix}`;
}

function json(body, status = 200) {
  return { status, contentType: 'application/json', body: JSON.stringify(body) };
}

function sampleImageSvg(seedIndex) {
  const stops = [['#2a3a4a', '#1d2430'], ['#3a2f4a', '#241d30'], ['#2f4a3a', '#1d3024']][seedIndex % 3];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${stops[0]}"/><stop offset="1" stop-color="${stops[1]}"/></linearGradient></defs><rect width="96" height="96" fill="url(#g)"/></svg>`;
}

async function installRoutes(page, controls) {
  await page.route('**/config**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== 'GET' || !matchesApiPath(url.pathname, '/config')) {
      await route.fallback();
      return;
    }
    await route.fulfill(json({
      ok: true,
      config: {
        provider: 'ollama',
        model: 'llama3.1:8b',
        base_url: 'http://127.0.0.1:11434/v1',
        timeout_sec: 120,
        max_retries: 2,
      },
      // max_retries is locked by an environment override, as board 05 draws it.
      sources: { provider: 'config', model: 'config', max_retries: 'env' },
      providers: [
        { id: 'ollama', label: 'Ollama (local)' },
        { id: 'openai', label: 'OpenAI' },
      ],
      apply: {},
      schema: {},
    }));
  });

  await page.route('**/llm/models**', async (route) => {
    const url = new URL(route.request().url());
    if (!matchesApiPath(url.pathname, '/llm/models')) {
      await route.fallback();
      return;
    }
    await route.fulfill(json({ ok: true, models: MODEL_NAMES.map((name, index) => (index === 0 ? 'llama3.1:8b' : name)) }));
  });

  await page.route('**/llm/test**', async (route) => {
    const url = new URL(route.request().url());
    if (!matchesApiPath(url.pathname, '/llm/test')) {
      await route.fallback();
      return;
    }
    await route.fulfill(json({ ok: true, response: 'pong', latency_ms: 42 }));
  });

  await page.route('**/secrets/status**', async (route) => {
    const url = new URL(route.request().url());
    if (!matchesApiPath(url.pathname, '/secrets/status')) {
      await route.fallback();
      return;
    }
    await route.fulfill(json({ ok: true, secrets: {} }));
  });

  await page.route('**/approvals**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== 'GET' || !matchesApiPath(url.pathname, '/approvals')) {
      await route.fallback();
      return;
    }
    const filter = String(url.searchParams.get('status') || '').trim().toLowerCase();
    const approvals = filter ? SAMPLE_APPROVALS.filter((item) => item.status === filter) : SAMPLE_APPROVALS;
    await route.fulfill(json({ ok: true, approvals }));
  });

  await page.route('**/assist/planner/profiles**', async (route) => {
    const url = new URL(route.request().url());
    if (!matchesApiPath(url.pathname, '/assist/planner/profiles')) {
      await route.fallback();
      return;
    }
    await route.fulfill(json({
      ok: true,
      profiles: [{ id: 'SDXL-v1', label: 'SDXL v1' }, { id: 'Flux-v1', label: 'Flux v1' }],
      default_profile: 'SDXL-v1',
    }));
  });

  // The planner request is held until the capture tool releases it, so the running state can be
  // captured at rest. `window.__releasePlanner()` is not needed: the gate lives on the Node side.
  await page.route('**/assist/planner', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== 'POST' || !matchesApiPath(url.pathname, '/assist/planner')) {
      await route.fallback();
      return;
    }
    controls.plannerRequests += 1;
    if (controls.holdPlanner) {
      await controls.plannerGate;
    }
    await route.fulfill(json(SAMPLE_PLAN));
  });

  // Same gate for the Refiner: held until the capture tool releases it, so the running state is stable.
  // The exact-path match leaves `/assist/refiner/stream` alone; capabilities do not advertise streaming.
  await page.route('**/assist/refiner', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== 'POST' || !matchesApiPath(url.pathname, '/assist/refiner')) {
      await route.fallback();
      return;
    }
    controls.refinerRequests += 1;
    if (controls.holdRefiner) {
      await controls.refinerGate;
    }
    await route.fulfill(json(SAMPLE_REFINEMENT));
  });

  // Library presets: the list (a plain array, as the server returns it) and one preset by id.
  await page.route('**/presets**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== 'GET') {
      await route.fallback();
      return;
    }
    if (matchesApiPath(url.pathname, '/presets')) {
      const category = String(url.searchParams.get('category') || '').trim();
      await route.fulfill(json(category ? SAMPLE_PRESETS.filter((item) => item.category === category) : SAMPLE_PRESETS));
      return;
    }
    const idMatch = /^\/(?:openclaw|moltbot)\/presets\/([^/]+)$/.exec(normalizeApiPath(url.pathname));
    if (idMatch) {
      const preset = SAMPLE_PRESETS.find((item) => item.id === decodeURIComponent(idMatch[1]));
      await route.fulfill(preset ? json(preset) : json({ error: 'Not Found' }, 404));
      return;
    }
    await route.fallback();
  });

  // Parameter Lab: the sweep plan, and the per-run status updates (accepted and ignored).
  await page.route('**/lab/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'POST' && matchesApiPath(url.pathname, '/lab/sweep')) {
      await route.fulfill(json({ ok: true, plan: SAMPLE_LAB_PLAN }));
      return;
    }
    if (request.method() === 'POST' && /\/lab\/experiments\/[^/]+\/runs\/\d+$/.test(url.pathname)) {
      await route.fulfill(json({ ok: true }));
      return;
    }
    await route.fallback();
  });

  // Model Manager: catalog search, download tasks (also polled every 3 s with `since_seq`) and installations.
  await page.route('**/models/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== 'GET') {
      await route.fallback();
      return;
    }
    if (matchesApiPath(url.pathname, '/models/search')) {
      await route.fulfill(json({ ok: true, items: SAMPLE_MODEL_ITEMS }));
      return;
    }
    if (matchesApiPath(url.pathname, '/models/downloads')) {
      await route.fulfill(json({ ok: true, tasks: SAMPLE_DOWNLOAD_TASKS }));
      return;
    }
    if (matchesApiPath(url.pathname, '/models/installations')) {
      await route.fulfill(json({ ok: true, installations: SAMPLE_INSTALLATIONS }));
      return;
    }
    await route.fallback();
  });

  // Explorer: the inventory snapshot and the preflight report.
  await page.route('**/preflight**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'GET' && matchesApiPath(url.pathname, '/preflight/inventory')) {
      await route.fulfill(json(SAMPLE_INVENTORY));
      return;
    }
    if (request.method() === 'POST' && matchesApiPath(url.pathname, '/preflight')) {
      await route.fulfill(json(SAMPLE_PREFLIGHT_REPORT));
      return;
    }
    await route.fallback();
  });

  // Packs: the real server answers `{ ok, packs }`. Both pages get that shape. The Library page reads the
  // body as a list, so with this response its Packs filter renders "No items found." (a product defect that
  // the before picture of board 09 frame C records as it is; the fixture must not hide it with an array).
  await page.route('**/packs', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== 'GET' || !matchesApiPath(url.pathname, '/packs')) {
      await route.fallback();
      return;
    }
    await route.fulfill(json({ ok: true, packs: controls.packsEmpty ? [] : SAMPLE_PACKS_PAGE }));
  });

  // Pack import is held (never answered until released), so the page stays in its "Importing..." state.
  await page.route('**/packs/import**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== 'POST' || !matchesApiPath(url.pathname, '/packs/import')) {
      await route.fallback();
      return;
    }
    controls.importRequests += 1;
    await controls.importGate;
    await route.fulfill(json({ ok: true, pack: { name: 'anime-styles', version: '1.2.0' } }));
  });

  await page.route('**/pnginfo', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== 'POST' || !matchesApiPath(url.pathname, '/pnginfo')) {
      await route.fallback();
      return;
    }
    await route.fulfill(json(SAMPLE_PNG_INFO));
  });

  await page.route('**/view**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== '/view') {
      await route.fallback();
      return;
    }
    const name = url.searchParams.get('filename') || '';
    const index = name.endsWith('_b.png') ? 1 : name.endsWith('_c.png') ? 2 : 0;
    await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: sampleImageSvg(index) });
  });
}

/**
 * Open the board harness with one page's fixture data, and select that page's tab.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{ fixture: keyof typeof BOARD_FIXTURE_PAGES, width?: number, theme?: 'dark' | 'light',
 *           holdPlanner?: boolean, holdRefiner?: boolean }} options
 * @returns {Promise<{ releasePlanner: () => void, releaseRefiner: () => void, releaseImport: () => void,
 *           controls: object }>}
 */
export async function openBoardPage(
  page,
  { fixture, width = 560, theme = 'dark', holdPlanner = false, holdRefiner = false },
) {
  const spec = BOARD_FIXTURE_PAGES[fixture];
  if (!spec) {
    throw new Error(`Unknown board fixture: ${fixture}`);
  }

  let releasePlanner = () => {};
  let releaseRefiner = () => {};
  let releaseImport = () => {};
  const controls = {
    holdPlanner,
    plannerRequests: 0,
    plannerGate: new Promise((resolve) => {
      releasePlanner = resolve;
    }),
    packsEmpty: fixture === 'packs-importing',
    importRequests: 0,
    importGate: new Promise((resolve) => {
      releaseImport = resolve;
    }),
    holdRefiner,
    refinerRequests: 0,
    refinerGate: new Promise((resolve) => {
      releaseRefiner = resolve;
    }),
  };

  await page.setViewportSize({ width: 1280, height: 900 });
  await mockComfyUiCore(page);
  await installRoutes(page, controls);

  await page.addInitScript(
    ({ health, capabilities, jobsKey, jobs, notesKey, notes, seedJobs, seedNotes }) => {
      window.__openclawBoardFixture = { health, capabilities };
      try {
        // Start from clean storage so a capture never inherits state from an earlier run.
        window.localStorage.clear();
        window.sessionStorage.clear();
        if (seedJobs) window.localStorage.setItem(jobsKey, JSON.stringify(jobs));
        if (seedNotes) window.localStorage.setItem(notesKey, JSON.stringify(notes));
      } catch {
        // Storage can be unavailable in a restricted context; the page still renders without it.
      }
    },
    {
      health: HEALTH,
      capabilities: CAPABILITIES,
      jobsKey: JOB_STORAGE_KEY,
      jobs: SAMPLE_JOBS,
      notesKey: NOTIFICATION_STORAGE_KEY,
      notes: SAMPLE_NOTIFICATIONS,
      seedJobs: fixture === 'jobs',
      seedNotes: fixture === 'alerts',
    },
  );

  await page.goto(`test-board-harness.html?width=${width}&theme=${theme}`);
  await waitForOpenClawReady(page);
  if (fixture.startsWith('parameter-lab')) {
    await installParameterLabHost(page);
  }
  if (spec.tab !== 'Settings') {
    await clickTab(page, spec.tab);
  }
  return { releasePlanner, releaseRefiner, releaseImport, controls };
}
