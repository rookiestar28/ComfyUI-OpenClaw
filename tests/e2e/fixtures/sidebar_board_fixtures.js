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
 *           holdPlanner?: boolean }} options
 * @returns {Promise<{ releasePlanner: () => void, controls: object }>}
 */
export async function openBoardPage(page, { fixture, width = 560, theme = 'dark', holdPlanner = false }) {
  const spec = BOARD_FIXTURE_PAGES[fixture];
  if (!spec) {
    throw new Error(`Unknown board fixture: ${fixture}`);
  }

  let releasePlanner = () => {};
  const controls = {
    holdPlanner,
    plannerRequests: 0,
    plannerGate: new Promise((resolve) => {
      releasePlanner = resolve;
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
  if (spec.tab !== 'Settings') {
    await clickTab(page, spec.tab);
  }
  return { releasePlanner, controls };
}
