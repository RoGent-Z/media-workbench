/* Classic same-origin worker for single-threaded @ffmpeg/core UMD (0.12.x).
 * Works on GitHub Pages with zero COOP/COEP headers and no SharedArrayBuffer.
 */
'use strict';

let ffmpeg = null;

async function loadCore({ coreURL, wasmURL, wasmBinary }) {
  const first = !ffmpeg;
  if (!coreURL) {
    throw new Error('Missing coreURL for FFmpeg worker');
  }
  // Load classic UMD bundle (exposes global createFFmpegCore).
  importScripts(coreURL);
  if (typeof self.createFFmpegCore !== 'function') {
    throw new Error('createFFmpegCore not found after importScripts');
  }

  const opts = {};
  if (wasmBinary) {
    opts.wasmBinary = wasmBinary;
  } else if (wasmURL) {
    opts.mainScriptUrlOrBlob = `${coreURL}#${btoa(JSON.stringify({ wasmURL }))}`;
    opts.locateFile = (p) => (p.endsWith('.wasm') ? wasmURL : p);
  }

  ffmpeg = await self.createFFmpegCore(opts);
  ffmpeg.setLogger((data) => {
    self.postMessage({ type: 'LOG', data });
  });
  ffmpeg.setProgress((data) => {
    self.postMessage({ type: 'PROGRESS', data });
  });
  return first;
}

function runExec({ args, timeout = -1 }) {
  ffmpeg.setTimeout(timeout);
  ffmpeg.exec(...args);
  const ret = ffmpeg.ret;
  ffmpeg.reset();
  return ret;
}

function runProbe({ args, timeout = -1 }) {
  ffmpeg.setTimeout(timeout);
  ffmpeg.ffprobe(...args);
  const ret = ffmpeg.ret;
  ffmpeg.reset();
  return ret;
}

self.onmessage = async ({ data: msg }) => {
  const { id, type, data: payload } = msg || {};
  const transfer = [];
  let result;

  try {
    if (type !== 'LOAD' && !ffmpeg) {
      throw new Error('FFmpeg core is not loaded');
    }
    switch (type) {
      case 'LOAD':
        result = await loadCore(payload || {});
        break;
      case 'EXEC':
        result = runExec(payload || {});
        break;
      case 'FFPROBE':
        result = runProbe(payload || {});
        break;
      case 'WRITE_FILE':
        ffmpeg.FS.writeFile(payload.path, payload.data);
        result = true;
        break;
      case 'READ_FILE':
        result = ffmpeg.FS.readFile(payload.path, payload.encoding ? { encoding: payload.encoding } : undefined);
        if (result instanceof Uint8Array) {
          transfer.push(result.buffer);
        }
        break;
      case 'DELETE_FILE':
        try { ffmpeg.FS.unlink(payload.path); } catch (_) { /* ignore missing */ }
        result = true;
        break;
      case 'CREATE_DIR':
        try { ffmpeg.FS.mkdir(payload.path); } catch (_) { /* ignore exists */ }
        result = true;
        break;
      case 'LIST_DIR': {
        const names = ffmpeg.FS.readdir(payload.path);
        result = names.map((name) => {
          let isDir = false;
          try {
            const stat = ffmpeg.FS.stat(`${payload.path.replace(/\/$/, '')}/${name}`);
            isDir = ffmpeg.FS.isDir(stat.mode);
          } catch (_) { /* ignore */ }
          return { name, isDir };
        });
        break;
      }
      case 'RM_SAFE':
        try {
          const stat = ffmpeg.FS.stat(payload.path);
          if (ffmpeg.FS.isDir(stat.mode)) {
            const entries = ffmpeg.FS.readdir(payload.path).filter((n) => n !== '.' && n !== '..');
            for (const name of entries) {
              try { ffmpeg.FS.unlink(`${payload.path}/${name}`); } catch (_) { /* ignore */ }
            }
            ffmpeg.FS.rmdir(payload.path);
          } else {
            ffmpeg.FS.unlink(payload.path);
          }
        } catch (_) { /* ignore missing */ }
        result = true;
        break;
      default:
        throw new Error(`Unknown worker message type: ${type}`);
    }
  } catch (err) {
    self.postMessage({
      id,
      type: 'ERROR',
      data: err && err.message ? err.message : String(err)
    });
    return;
  }

  self.postMessage({ id, type, data: result }, transfer);
};
