import { icon } from './core/icons.js';
import { formatBytes } from './core/format.js';
import { ENGINE_SOURCES, ffmpegManager } from './core/ffmpeg-client.js';
import { showToast } from './core/ui.js';
import { mountHome } from './views/home.js';
import { mountVideo } from './views/video.js';
import { mountAudio } from './views/audio.js';
import { mountImage } from './views/image.js';
import { mountSubtitle } from './views/subtitle.js';
import { mountBatch } from './views/batch.js';
import { mountProbe } from './views/probe.js';

const THEME_KEY = 'media-workbench:theme:v1';

const ROUTES = {
  home: mountHome,
  video: mountVideo,
  audio: mountAudio,
  image: mountImage,
  subtitle: mountSubtitle,
  batch: mountBatch,
  probe: mountProbe
};

const sessionStats = {
  exportedCount: 0,
  exportedBytes: 0
};

let currentUnmount = null;
let currentRoute = 'home';
let localJsFile = null;
let localWasmFile = null;

function applyTheme(theme) {
  const mode = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', mode);
  const meta = document.getElementById('themeColorMeta');
  if (meta) meta.setAttribute('content', mode === 'dark' ? '#121210' : '#f4f1ea');
  const btn = document.getElementById('themeBtn');
  if (btn) btn.innerHTML = icon(mode === 'dark' ? 'sun' : 'moon', 17);
  try { localStorage.setItem(THEME_KEY, mode); } catch (_) { /* ignore */ }
}

function initTheme() {
  let saved = '';
  try { saved = localStorage.getItem(THEME_KEY) || ''; } catch (_) { /* ignore */ }
  if (!saved && window.matchMedia?.('(prefers-color-scheme: dark)').matches) saved = 'dark';
  applyTheme(saved || 'light');
}

function syncFullscreenIcon() {
  const btn = document.getElementById('fullscreenBtn');
  if (!btn) return;
  const active = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  btn.innerHTML = icon(active ? 'minimize' : 'maximize', 17);
}

function toggleFullscreen() {
  const doc = document;
  const el = doc.documentElement;
  if (doc.fullscreenElement || doc.webkitFullscreenElement) {
    const exit = doc.exitFullscreen || doc.webkitExitFullscreen;
    if (exit) exit.call(doc).catch(() => {});
  } else {
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (req) req.call(el).catch(() => showToast('当前环境不支持全屏', 'warn'));
    else showToast('当前环境不支持全屏', 'warn');
  }
}

function syncEngineDrawer(snap) {
  const dot = document.getElementById('engineDot');
  if (dot) {
    dot.className = 'engine-dot';
    if (snap.loaded) dot.classList.add('is-ready');
    else if (snap.loading || snap.busy) dot.classList.add('is-busy');
    else if (snap.cached) dot.classList.add('is-cached');
  }
  const st = document.getElementById('engStatusText');
  if (st) st.textContent = snap.statusText;
  const cacheEl = document.getElementById('engCacheText');
  if (cacheEl) cacheEl.textContent = snap.cached ? `已缓存 (${formatBytes(snap.cacheBytes)})` : '未缓存';

  const progWrap = document.getElementById('engProgWrap');
  const progFill = document.getElementById('engProgFill');
  if (progWrap && progFill) {
    progWrap.hidden = !snap.loading && !snap.busy;
    progFill.style.width = `${Math.round((snap.progress || 0) * 100)}%`;
  }
  const stopBtn = document.getElementById('engStopBtn');
  if (stopBtn) stopBtn.hidden = !snap.loading && !snap.busy;
  const preloadBtn = document.getElementById('engPreloadBtn');
  if (preloadBtn) preloadBtn.disabled = snap.loading || snap.loaded;

  const logBox = document.getElementById('engLogBox');
  if (logBox) logBox.textContent = snap.logs.slice(-80).join('\n') || '暂无日志';
}

function parseRoute() {
  const hash = (location.hash || '#home').replace(/^#\/?/, '').split('/')[0].toLowerCase();
  return ROUTES[hash] ? hash : 'home';
}

function mountRoute(route, files = []) {
  const target = ROUTES[route] ? route : 'home';
  if (typeof currentUnmount === 'function') {
    try { currentUnmount(); } catch (_) { /* ignore */ }
    currentUnmount = null;
  }
  currentRoute = target;
  document.querySelectorAll('.nav-tab').forEach((a) => {
    const active = a.dataset.route === target;
    a.classList.toggle('is-active', active);
    if (active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });

  const root = document.getElementById('appRoot');
  root.classList.remove('page-settle');
  void root.offsetWidth;
  root.classList.add('page-settle');

  const ctx = {
    navigate: (nextRoute) => {
      if (location.hash !== `#${nextRoute}`) location.hash = `#${nextRoute}`;
      else mountRoute(nextRoute);
    },
    handoff: (nextRoute, nextFiles) => {
      if (location.hash !== `#${nextRoute}`) {
        pendingHandoff = { route: nextRoute, files: nextFiles };
        location.hash = `#${nextRoute}`;
      } else {
        mountRoute(nextRoute, nextFiles);
      }
    },
    recordExport: (bytes) => {
      sessionStats.exportedCount += 1;
      sessionStats.exportedBytes += Math.max(0, Number(bytes) || 0);
    },
    getSessionStats: () => ({ ...sessionStats })
  };

  currentUnmount = ROUTES[target](root, ctx, files);
}

let pendingHandoff = null;

function initShell() {
  initTheme();
  syncFullscreenIcon();

  const closeBtn = document.getElementById('engineCloseBtn');
  if (closeBtn) closeBtn.innerHTML = icon('x', 16);

  const srcSelect = document.getElementById('engSourceSelect');
  if (srcSelect) {
    srcSelect.innerHTML = ENGINE_SOURCES.map((s) => `<option value="${s.id}">${s.label}</option>`).join('');
    srcSelect.addEventListener('change', () => ffmpegManager.setSource(srcSelect.value));
  }

  document.getElementById('themeBtn')?.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    applyTheme(cur === 'dark' ? 'light' : 'dark');
  });

  document.getElementById('fullscreenBtn')?.addEventListener('click', toggleFullscreen);
  document.addEventListener('fullscreenchange', syncFullscreenIcon);
  document.addEventListener('webkitfullscreenchange', syncFullscreenIcon);

  const drawer = document.getElementById('engineDrawer');
  document.getElementById('engineBtn')?.addEventListener('click', () => {
    drawer.hidden = false;
    ffmpegManager.checkCache();
    syncEngineDrawer(ffmpegManager.snapshot());
  });
  document.getElementById('engineCloseBtn')?.addEventListener('click', () => { drawer.hidden = true; });
  drawer?.addEventListener('click', (e) => { if (e.target === drawer) drawer.hidden = true; });

  document.getElementById('engPreloadBtn')?.addEventListener('click', async () => {
    try {
      await ffmpegManager.load();
      showToast('音视频引擎已就绪', 'ok');
    } catch (err) {
      showToast(err.message || '加载失败', 'error', 4500);
    }
  });
  document.getElementById('engClearCacheBtn')?.addEventListener('click', async () => {
    await ffmpegManager.clearCache();
    showToast('已清理引擎缓存', 'ok');
  });
  document.getElementById('engStopBtn')?.addEventListener('click', () => ffmpegManager.terminate());

  document.getElementById('engLocalJsInput')?.addEventListener('change', (e) => {
    localJsFile = e.target.files?.[0] || null;
    document.getElementById('engLocalJsLabel').textContent = localJsFile ? localJsFile.name.slice(0, 18) : '选择 ffmpeg-core.js';
  });
  document.getElementById('engLocalWasmInput')?.addEventListener('change', (e) => {
    localWasmFile = e.target.files?.[0] || null;
    document.getElementById('engLocalWasmLabel').textContent = localWasmFile ? localWasmFile.name.slice(0, 18) : '选择 ffmpeg-core.wasm';
  });
  document.getElementById('engLoadLocalBtn')?.addEventListener('click', async () => {
    try {
      await ffmpegManager.loadFromLocalFiles(localJsFile, localWasmFile);
      showToast('本地离线引擎已启用', 'ok');
    } catch (err) {
      showToast(err.message || '本地加载失败', 'error');
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && drawer && !drawer.hidden) {
      drawer.hidden = true;
    }
  });

  ffmpegManager.onChange(syncEngineDrawer);
  syncEngineDrawer(ffmpegManager.snapshot());

  window.addEventListener('hashchange', () => {
    const route = parseRoute();
    const files = pendingHandoff && pendingHandoff.route === route ? pendingHandoff.files : [];
    pendingHandoff = null;
    mountRoute(route, files);
  });

  mountRoute(parseRoute());
}

initShell();
