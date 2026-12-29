// Single-threaded FFmpeg WASM manager with Cache Storage persistence,
// multi-CDN fallback, streaming download progress, abort/reset and offline file loading.

const CACHE_NAME = 'media-workbench-ffmpeg-v1';

export const ENGINE_SOURCES = [
  {
    id: 'jsdelivr',
    label: 'jsDelivr CDN',
    js: 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.js',
    wasm: 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.wasm'
  },
  {
    id: 'unpkg',
    label: 'unpkg CDN',
    js: 'https://unpkg.com/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.js',
    wasm: 'https://unpkg.com/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.wasm'
  }
];

function getVersionSuffix() {
  try {
    const scripts = document.querySelectorAll('script[src*="app.js"]');
    if (scripts.length) {
      const src = scripts[0].getAttribute('src') || '';
      const q = src.split('?')[1];
      if (q) return `?${q}`;
    }
  } catch (_) { /* ignore */ }
  return '';
}

class FFmpegManager {
  constructor() {
    this.worker = null;
    this.loaded = false;
    this.loading = false;
    this.busy = false;
    this.activeSource = ENGINE_SOURCES[0].id;
    this.cached = false;
    this.cacheBytes = 0;
    this.progress = 0;
    this.statusText = '未加载（点击转码或预载时按需获取，约 31 MB）';
    this.logs = [];
    this.maxLogs = 400;
    this.msgId = 1;
    this.pending = new Map();
    this.listeners = new Set();
    this.downloadController = null;
    this.coreBlobUrl = null;
    this.lastRunLogs = [];
    this.checkCache();
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    const snap = this.snapshot();
    for (const fn of this.listeners) {
      try { fn(snap); } catch (_) { /* ignore */ }
    }
  }

  snapshot() {
    return {
      loaded: this.loaded,
      loading: this.loading,
      busy: this.busy,
      cached: this.cached,
      cacheBytes: this.cacheBytes,
      activeSource: this.activeSource,
      progress: this.progress,
      statusText: this.statusText,
      logs: this.logs
    };
  }

  pushLog(message) {
    if (!message) return;
    const line = String(message);
    this.logs.push(line);
    if (this.logs.length > this.maxLogs) this.logs.splice(0, this.logs.length - this.maxLogs);
    this.lastRunLogs.push(line);
    if (this.lastRunLogs.length > 200) this.lastRunLogs.shift();
    this.emit();
  }

  clearLogs() {
    this.logs = [];
    this.lastRunLogs = [];
    this.emit();
  }

  async checkCache() {
    if (!('caches' in window)) return false;
    try {
      const cache = await caches.open(CACHE_NAME);
      let bytes = 0;
      for (const src of ENGINE_SOURCES) {
        const resJs = await cache.match(src.js);
        const resWasm = await cache.match(src.wasm);
        if (resJs && resWasm) {
          const buf = await resWasm.clone().arrayBuffer();
          bytes = buf.byteLength;
          this.cached = true;
          this.cacheBytes = bytes;
          if (!this.loaded && !this.loading) {
            this.activeSource = src.id;
            this.statusText = '已缓存（下次使用秒开）';
          }
          this.emit();
          return true;
        }
      }
      this.cached = false;
      this.cacheBytes = 0;
      this.emit();
      return false;
    } catch (_) {
      return false;
    }
  }

  async clearCache() {
    if ('caches' in window) {
      await caches.delete(CACHE_NAME);
    }
    this.cached = false;
    this.cacheBytes = 0;
    if (!this.loaded) {
      this.statusText = '缓存已清理（按需重新加载）';
    }
    this.emit();
  }

  setSource(sourceId) {
    if (ENGINE_SOURCES.some((s) => s.id === sourceId)) {
      this.activeSource = sourceId;
      this.emit();
    }
  }

  async fetchWithProgress(url, signal, onProgress, label) {
    let cache = null;
    if ('caches' in window) {
      try {
        cache = await caches.open(CACHE_NAME);
        const hit = await cache.match(url);
        if (hit) {
          const buf = await hit.arrayBuffer();
          onProgress?.(1, buf.byteLength, buf.byteLength, true);
          return buf;
        }
      } catch (_) { /* ignore */ }
    }

    const res = await fetch(url, { mode: 'cors', signal });
    if (!res.ok) throw new Error(`${label} 下载失败：HTTP ${res.status}`);
    const total = Number(res.headers.get('content-length')) || 0;

    if (!res.body || !res.body.getReader) {
      const buf = await res.arrayBuffer();
      if (cache) {
        try {
          await cache.put(url, new Response(buf.slice(0), { headers: { 'Content-Type': res.headers.get('content-type') || 'application/octet-stream' } }));
        } catch (_) { /* quota */ }
      }
      onProgress?.(1, buf.byteLength, buf.byteLength, false);
      return buf;
    }

    const reader = res.body.getReader();
    const chunks = [];
    let loaded = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.byteLength;
      if (total > 0) onProgress?.(Math.min(0.99, loaded / total), loaded, total, false);
      else onProgress?.(0, loaded, 0, false);
    }

    const out = new Uint8Array(loaded);
    let off = 0;
    for (const c of chunks) {
      out.set(c, off);
      off += c.byteLength;
    }
    const buf = out.buffer;
    if (cache) {
      try {
        const mime = url.endsWith('.wasm') ? 'application/wasm' : 'application/javascript; charset=utf-8';
        await cache.put(url, new Response(buf.slice(0), { headers: { 'Content-Type': mime } }));
      } catch (_) { /* quota */ }
    }
    onProgress?.(1, loaded, loaded, false);
    return buf;
  }

  ensureWorker(onProgress) {
    if (this.worker) return this.worker;
    const workerUrl = `./js/ffmpeg-worker.js${getVersionSuffix()}`;
    const worker = new Worker(workerUrl);
    worker.onmessage = ({ data: msg }) => {
      if (!msg) return;
      if (msg.type === 'LOG') {
        if (msg.data && msg.data.message) {
          this.pushLog(msg.data.message);
        }
        return;
      }
      if (msg.type === 'PROGRESS') {
        const p = Number(msg.data?.progress);
        if (Number.isFinite(p)) {
          this.progress = Math.max(0, Math.min(1, p));
          if (this._activeProgressCb) this._activeProgressCb(this.progress, msg.data?.time || 0);
          this.emit();
        }
        return;
      }
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      if (msg.type === 'ERROR') entry.reject(new Error(msg.data || 'FFmpeg 执行错误'));
      else entry.resolve(msg.data);
    };
    worker.onerror = (ev) => {
      const err = new Error(ev.message || 'FFmpeg Worker 运行错误');
      for (const entry of this.pending.values()) entry.reject(err);
      this.pending.clear();
      this.loaded = false;
      this.busy = false;
      this.statusText = '引擎发生异常，请重试';
      this.emit();
    };
    this.worker = worker;
    this._activeProgressCb = onProgress || null;
    return worker;
  }

  call(type, data, transfer = []) {
    return new Promise((resolve, reject) => {
      if (!this.worker) {
        reject(new Error('Worker 尚未初始化'));
        return;
      }
      const id = this.msgId++;
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, type, data }, transfer);
    });
  }

  async load(onStatus) {
    if (this.loaded) return true;
    if (this.loading) {
      while (this.loading) {
        await new Promise((r) => setTimeout(r, 120));
      }
      if (this.loaded) return true;
      throw new Error('引擎加载已取消或失败');
    }

    this.loading = true;
    this.progress = 0;
    this.statusText = '准备加载音视频引擎…';
    this.downloadController = new AbortController();
    this.emit();

    // Put preferred source first, fallback to remaining sources.
    const orderedSources = [
      ...ENGINE_SOURCES.filter((s) => s.id === this.activeSource),
      ...ENGINE_SOURCES.filter((s) => s.id !== this.activeSource)
    ];

    let lastError = null;
    try {
      for (const src of orderedSources) {
        try {
          onStatus?.(`正在从 ${src.label} 获取引擎核心…`, 0.02);
          this.statusText = `连接 ${src.label}…`;
          this.emit();

          const jsBuf = await this.fetchWithProgress(
            src.js,
            this.downloadController.signal,
            null,
            'ffmpeg-core.js'
          );

          const wasmBuf = await this.fetchWithProgress(
            src.wasm,
            this.downloadController.signal,
            (ratio, got, total, fromCache) => {
              const pct = ratio > 0 ? Math.round(ratio * 100) : 0;
              const mb = (got / (1024 * 1024)).toFixed(1);
              const totalMb = total > 0 ? (total / (1024 * 1024)).toFixed(1) : '?';
              const text = fromCache
                ? '从本地缓存载入引擎…'
                : total > 0
                  ? `下载引擎 ${pct}%（${mb} / ${totalMb} MB）`
                  : `下载引擎（已接收 ${mb} MB）`;
              this.statusText = text;
              this.progress = fromCache ? 0.9 : ratio * 0.9;
              onStatus?.(text, this.progress);
              this.emit();
            },
            'ffmpeg-core.wasm'
          );

          if (this.coreBlobUrl) {
            URL.revokeObjectURL(this.coreBlobUrl);
          }
          this.coreBlobUrl = URL.createObjectURL(new Blob([jsBuf], { type: 'application/javascript' }));

          this.statusText = '正在初始化 WASM 运行环境…';
          onStatus?.(this.statusText, 0.94);
          this.emit();

          this.ensureWorker();
          await this.call('LOAD', { coreURL: this.coreBlobUrl, wasmBinary: wasmBuf }, [wasmBuf]);

          this.loaded = true;
          this.activeSource = src.id;
          this.cached = true;
          this.progress = 1;
          this.statusText = `已就绪（${src.label}）`;
          onStatus?.(this.statusText, 1);
          this.emit();
          this.checkCache();
          return true;
        } catch (err) {
          if (err?.name === 'AbortError') throw new Error('已取消加载');
          lastError = err;
          this.pushLog(`[engine] ${src.label} 加载失败：${err.message}`);
        }
      }
      throw lastError || new Error('所有引擎源均加载失败，可切换源或导入本地 wasm 文件');
    } catch (err) {
      this.statusText = err.message || '引擎加载失败';
      this.emit();
      throw err;
    } finally {
      this.loading = false;
      this.downloadController = null;
      this.emit();
    }
  }

  async loadFromLocalFiles(jsFile, wasmFile) {
    if (!jsFile || !wasmFile) {
      throw new Error('需要同时选择 ffmpeg-core.js 与 ffmpeg-core.wasm');
    }
    this.terminate();
    this.loading = true;
    this.statusText = '正在从本地文件初始化引擎…';
    this.emit();
    try {
      const jsBuf = await jsFile.arrayBuffer();
      const wasmBuf = await wasmFile.arrayBuffer();
      if (this.coreBlobUrl) URL.revokeObjectURL(this.coreBlobUrl);
      this.coreBlobUrl = URL.createObjectURL(new Blob([jsBuf], { type: 'application/javascript' }));
      this.ensureWorker();
      await this.call('LOAD', { coreURL: this.coreBlobUrl, wasmBinary: wasmBuf }, [wasmBuf]);
      this.loaded = true;
      this.statusText = '已就绪（本地离线核心）';
      this.progress = 1;
      this.emit();
      return true;
    } catch (err) {
      this.statusText = `本地加载失败：${err.message}`;
      this.emit();
      throw err;
    } finally {
      this.loading = false;
      this.emit();
    }
  }

  terminate(reason = '已取消当前任务') {
    if (this.downloadController) {
      this.downloadController.abort();
      this.downloadController = null;
    }
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    for (const entry of this.pending.values()) {
      entry.reject(new Error(reason));
    }
    this.pending.clear();
    this.loaded = false;
    this.loading = false;
    this.busy = false;
    this.progress = 0;
    this._activeProgressCb = null;
    this.statusText = this.cached ? '已停止（本地缓存保留，下次操作自动恢复）' : '已停止';
    this.emit();
  }

  async runTask({ files = [], args = [], outputName, onProgress, onStatus, fontFile = null, dirs = [] }) {
    if (this.busy) {
      throw new Error('当前已有任务正在执行，请等待完成或先取消');
    }
    if (!this.loaded) {
      await this.load(onStatus);
    }

    this.busy = true;
    this.progress = 0;
    this.lastRunLogs = [];
    this._activeProgressCb = onProgress || null;
    this.emit();

    const cleanupPaths = [];
    const createdDirs = [];
    try {
      for (const d of dirs) {
        await this.call('CREATE_DIR', { path: d });
        createdDirs.push(d);
      }

      if (fontFile) {
        await this.call('CREATE_DIR', { path: '/fonts' });
        createdDirs.push('/fonts');
        const fontData = new Uint8Array(await fontFile.arrayBuffer());
        const fontPath = `/fonts/${fontFile.name.replace(/[^\w.\-]/g, '_')}`;
        await this.call('WRITE_FILE', { path: fontPath, data: fontData }, [fontData.buffer]);
        cleanupPaths.push(fontPath);
      }

      for (const item of files) {
        onStatus?.(`写入 ${item.name}…`, 0.02);
        let bytes;
        if (item.data instanceof Uint8Array) bytes = item.data.slice();
        else if (item.file && typeof item.file.arrayBuffer === 'function') {
          bytes = new Uint8Array(await item.file.arrayBuffer());
        } else if (typeof item.text === 'string') {
          bytes = new TextEncoder().encode(item.text);
        } else {
          continue;
        }
        await this.call('WRITE_FILE', { path: item.name, data: bytes }, [bytes.buffer]);
        cleanupPaths.push(item.name);
      }

      onStatus?.('正在执行处理…', 0.04);
      this.pushLog(`$ ffmpeg ${args.join(' ')}`);
      const code = await this.call('EXEC', { args });
      if (code !== 0) {
        const tail = this.lastRunLogs.slice(-10).join('\n');
        throw new Error(`FFmpeg 返回错误码 ${code}${tail ? '\n' + tail : ''}`);
      }

      if (outputName) {
        cleanupPaths.push(outputName);
        const outBytes = await this.call('READ_FILE', { path: outputName });
        return { code, data: outBytes, logs: [...this.lastRunLogs] };
      }
      return { code, data: null, logs: [...this.lastRunLogs] };
    } finally {
      if (this.worker && this.loaded) {
        for (const p of cleanupPaths) {
          try { await this.call('DELETE_FILE', { path: p }); } catch (_) { /* ignore */ }
        }
        for (const d of createdDirs.reverse()) {
          try { await this.call('RM_SAFE', { path: d }); } catch (_) { /* ignore */ }
        }
      }
      this._activeProgressCb = null;
      this.busy = false;
      this.emit();
    }
  }

  async runMultiOutputTask({ files = [], args = [], outputPrefix, outputExt = 'png', onProgress, onStatus }) {
    if (this.busy) {
      throw new Error('当前已有任务正在执行，请等待完成或先取消');
    }
    if (!this.loaded) {
      await this.load(onStatus);
    }

    this.busy = true;
    this.progress = 0;
    this.lastRunLogs = [];
    this._activeProgressCb = onProgress || null;
    this.emit();

    const outDir = '/out_batch';
    const cleanup = [];
    try {
      await this.call('CREATE_DIR', { path: outDir });
      for (const item of files) {
        const bytes = item.data instanceof Uint8Array
          ? item.data.slice()
          : new Uint8Array(await item.file.arrayBuffer());
        await this.call('WRITE_FILE', { path: item.name, data: bytes }, [bytes.buffer]);
        cleanup.push(item.name);
      }

      const code = await this.call('EXEC', { args });
      if (code !== 0) {
        const tail = this.lastRunLogs.slice(-8).join('\n');
        throw new Error(`FFmpeg 返回错误码 ${code}${tail ? '\n' + tail : ''}`);
      }

      const entries = await this.call('LIST_DIR', { path: outDir });
      const outputs = [];
      for (const ent of entries) {
        if (ent.isDir || ent.name === '.' || ent.name === '..') continue;
        if (outputExt && !ent.name.toLowerCase().endsWith(`.${outputExt}`)) continue;
        if (outputPrefix && !ent.name.startsWith(outputPrefix)) continue;
        const data = await this.call('READ_FILE', { path: `${outDir}/${ent.name}` });
        outputs.push({ name: ent.name, data });
      }
      outputs.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      return { code, outputs, logs: [...this.lastRunLogs] };
    } finally {
      if (this.worker && this.loaded) {
        for (const p of cleanup) {
          try { await this.call('DELETE_FILE', { path: p }); } catch (_) { /* ignore */ }
        }
        try { await this.call('RM_SAFE', { path: outDir }); } catch (_) { /* ignore */ }
      }
      this._activeProgressCb = null;
      this.busy = false;
      this.emit();
    }
  }

  async probeFile(file) {
    if (this.busy) {
      throw new Error('当前已有任务正在执行，请稍后再探测');
    }
    if (!this.loaded) {
      await this.load();
    }
    this.busy = true;
    this.lastRunLogs = [];
    this.emit();

    const safeName = `probe_in.${(file.name.split('.').pop() || 'bin').replace(/[^\w]/g, '')}`;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await this.call('WRITE_FILE', { path: safeName, data: bytes }, [bytes.buffer]);
      const outJson = 'probe_out.json';
      const args = [
        '-v', 'quiet',
        '-print_format', 'json',
        '-show_format',
        '-show_streams',
        safeName,
        '-o', outJson
      ];
      let code = 1;
      let parsed = null;
      try {
        code = await this.call('FFPROBE', { args });
        if (code === 0) {
          const text = await this.call('READ_FILE', { path: outJson, encoding: 'utf8' });
          parsed = JSON.parse(text);
          try { await this.call('DELETE_FILE', { path: outJson }); } catch (_) { /* ignore */ }
        }
      } catch (_) {
        parsed = null;
      }

      if (!parsed) {
        // Fallback: run ffmpeg -i and return raw metadata log
        try { await this.call('EXEC', { args: ['-i', safeName, '-hide_banner'] }); } catch (_) { /* expected exit 1 */ }
        return {
          json: null,
          rawLog: this.lastRunLogs.join('\n')
        };
      }
      return { json: parsed, rawLog: '' };
    } finally {
      if (this.worker && this.loaded) {
        try { await this.call('DELETE_FILE', { path: safeName }); } catch (_) { /* ignore */ }
      }
      this.busy = false;
      this.emit();
    }
  }
}

export const ffmpegManager = new FFmpegManager();
