import { icon } from '../core/icons.js';
import {
  BATCH_PRESETS,
  KIND_LABELS,
  buildOutputFilename,
  detectMediaKind,
  escapeHtml,
  formatBytes,
  formatDelta,
  getExtension,
  getMimeByExt,
  uniqueFilename
} from '../core/format.js';
import { buildAudioArgs, buildVideoArgs } from '../core/ffmpeg-args.js';
import { ffmpegManager } from '../core/ffmpeg-client.js';
import { createZipBlob } from '../core/zip.js';
import { buildIcoBlob } from '../core/ico.js';
import {
  bindDropzone,
  downloadBlob,
  encodeCanvasOutput,
  loadImageElement,
  renderImageWithOptions,
  showToast
} from '../core/ui.js';

export function mountBatch(container, ctx, initialFiles = []) {
  let jobs = []; // { id, file, kind, status, progress, resultBlob, resultName, error }
  let running = false;
  let stopRequested = false;
  let nextId = 1;
  let cleanups = [];

  container.innerHTML = `
    <div class="view-head">
      <div class="view-title-group">
        <h1 class="view-title">批量队列</h1>
      </div>
      <div class="view-actions">
        <button type="button" class="btn btn-secondary" id="batAddBtn">${icon('upload', 15)}<span>添加文件</span></button>
        <button type="button" class="btn btn-ghost" id="batClearBtn">${icon('trash', 15)}<span>清空</span></button>
        <input type="file" id="batFileInput" multiple hidden>
      </div>
    </div>

    <div class="batch-controls">
      <label class="field batch-preset-field">
        <span>转换预设</span>
        <select id="batPreset" class="select">
          ${BATCH_PRESETS.map((p) => `<option value="${p.id}">${escapeHtml(p.label)}</option>`).join('')}
        </select>
      </label>
      <div class="batch-btns">
        <button type="button" class="btn btn-primary" id="batStartBtn">${icon('play', 15)}<span>开始队列</span></button>
        <button type="button" class="btn btn-danger" id="batStopBtn" hidden>${icon('x', 15)}<span>停止</span></button>
        <button type="button" class="btn btn-secondary" id="batZipBtn" hidden>${icon('archive', 15)}<span>打包下载 ZIP</span></button>
      </div>
    </div>

    <div class="dropzone batch-drop" id="batDrop">
      <div class="dropzone-icon">${icon('layers', 24)}</div>
      <div class="dropzone-title">一次性拖入视频、音频、图片混合队列</div>
      <div class="dropzone-sub">自动识别文件类型，完成后一键打包 ZIP</div>
    </div>

    <div class="batch-summary tabular" id="batSummary" hidden></div>
    <div class="table-wrap" id="batTableWrap" hidden>
      <table class="data-table">
        <thead>
          <tr>
            <th>文件</th>
            <th style="width:70px">类型</th>
            <th style="width:96px">原始体积</th>
            <th style="width:160px">状态</th>
            <th style="width:130px">输出</th>
            <th style="width:88px">操作</th>
          </tr>
        </thead>
        <tbody id="batBody"></tbody>
      </table>
    </div>
  `;

  const $ = (s) => container.querySelector(s);

  const resolvePresetForJob = (preset, kind) => {
    if (preset.target === 'auto') {
      if (kind === 'video') return { kind: 'video', format: 'mp4', height: 720, crf: 24 };
      if (kind === 'audio') return { kind: 'audio', format: 'mp3', bitrate: '192k' };
      if (kind === 'image') return { kind: 'image', format: 'webp', quality: 0.82 };
      return null;
    }
    if (preset.kind === kind) return preset;
    return null;
  };

  const renderQueue = () => {
    const has = jobs.length > 0;
    $('#batTableWrap').hidden = !has;
    $('#batSummary').hidden = !has;
    $('#batDrop').hidden = has;
    if (!has) { $('#batZipBtn').hidden = true; return; }

    const doneJobs = jobs.filter((j) => j.status === 'done');
    const totalIn = doneJobs.reduce((s, j) => s + j.file.size, 0);
    const totalOut = doneJobs.reduce((s, j) => s + (j.resultBlob?.size || 0), 0);
    $('#batSummary').innerHTML = `队列 <strong>${jobs.length}</strong> 项 · 已完成 <strong>${doneJobs.length}</strong> 项${doneJobs.length ? ` · 体积 ${formatBytes(totalIn)} → ${formatBytes(totalOut)} (${formatDelta(totalIn, totalOut)})` : ''}`;
    $('#batZipBtn').hidden = doneJobs.length === 0;

    const statusLabel = (j) => {
      if (j.status === 'pending') return '<span class="muted">待处理</span>';
      if (j.status === 'running') return `<span>处理中 ${Math.round(j.progress * 100)}%</span>`;
      if (j.status === 'done') return '<span class="ok-text">完成</span>';
      if (j.status === 'skip') return '<span class="muted">与预设不匹配</span>';
      return `<span class="err-text" title="${escapeHtml(j.error || '')}">失败</span>`;
    };

    $('#batBody').innerHTML = jobs.map((j) => `
      <tr>
        <td class="cell-name">${escapeHtml(j.file.name)}</td>
        <td>${KIND_LABELS[j.kind] || '文件'}</td>
        <td class="tabular">${formatBytes(j.file.size)}</td>
        <td class="tabular">${statusLabel(j)}</td>
        <td class="tabular">${j.resultBlob ? `${formatBytes(j.resultBlob.size)} (${formatDelta(j.file.size, j.resultBlob.size)})` : '—'}</td>
        <td>
          <div class="queue-btns">
            ${j.resultBlob ? `<button type="button" class="icon-btn icon-btn-sm" data-dl="${j.id}" title="下载">${icon('download', 14)}</button>` : ''}
            <button type="button" class="icon-btn icon-btn-sm" data-del="${j.id}" title="移除" ${running ? 'disabled' : ''}>${icon('trash', 14)}</button>
          </div>
        </td>
      </tr>
    `).join('');

    $('#batBody').querySelectorAll('[data-dl]').forEach((b) => {
      b.addEventListener('click', () => {
        const job = jobs.find((x) => x.id === Number(b.dataset.dl));
        if (job?.resultBlob) downloadBlob(job.resultBlob, job.resultName);
      });
    });
    $('#batBody').querySelectorAll('[data-del]').forEach((b) => {
      b.addEventListener('click', () => {
        jobs = jobs.filter((x) => x.id !== Number(b.dataset.del));
        renderQueue();
      });
    });
  };

  const addFiles = (fileList) => {
    for (const f of fileList || []) {
      jobs.push({
        id: nextId++,
        file: f,
        kind: detectMediaKind(f),
        status: 'pending',
        progress: 0,
        resultBlob: null,
        resultName: '',
        error: ''
      });
    }
    renderQueue();
  };

  const processOneJob = async (job, spec) => {
    if (job.kind === 'image') {
      const loaded = await loadImageElement(job.file);
      try {
        const canvas = await renderImageWithOptions(loaded.img, {
          targetFormat: spec.format,
          quality: spec.quality ?? 0.85
        });
        const out = await encodeCanvasOutput(canvas, spec.format, spec.quality ?? 0.85, buildIcoBlob);
        return { blob: out.blob, name: buildOutputFilename(job.file.name, out.ext) };
      } finally {
        URL.revokeObjectURL(loaded.url);
      }
    }

    if (job.kind === 'video') {
      const inName = `b_in.${getExtension(job.file.name) || 'mp4'}`;
      const outExt = spec.format;
      const outName = `b_out.${outExt}`;
      const args = buildVideoArgs({
        inputName: inName,
        outputName: outName,
        format: spec.format,
        resolution: spec.height ? String(spec.height) : 'keep',
        customWidth: spec.width || 0,
        fps: spec.fps || 'keep',
        crf: spec.crf ?? 24,
        audioBitrate: spec.bitrate || '128k'
      });
      const res = await ffmpegManager.runTask({
        files: [{ name: inName, file: job.file }],
        args,
        outputName: outName,
        onProgress: (r) => { job.progress = r; renderQueue(); }
      });
      return {
        blob: new Blob([res.data], { type: getMimeByExt(outExt) }),
        name: buildOutputFilename(job.file.name, outExt)
      };
    }

    if (job.kind === 'audio') {
      const inName = `a_in.${getExtension(job.file.name) || 'mp3'}`;
      const outExt = spec.format === 'wav24' ? 'wav' : spec.format;
      const outName = `a_out.${outExt}`;
      const args = buildAudioArgs({
        inputName: inName,
        outputName: outName,
        format: spec.format,
        bitrate: spec.bitrate || '192k'
      });
      const res = await ffmpegManager.runTask({
        files: [{ name: inName, file: job.file }],
        args,
        outputName: outName,
        onProgress: (r) => { job.progress = r; renderQueue(); }
      });
      return {
        blob: new Blob([res.data], { type: getMimeByExt(outExt) }),
        name: buildOutputFilename(job.file.name, outExt)
      };
    }
    throw new Error('不支持的文件类型');
  };

  const runBatch = async () => {
    if (!jobs.length) { showToast('请先添加文件', 'warn'); return; }
    const preset = BATCH_PRESETS.find((p) => p.id === $('#batPreset').value) || BATCH_PRESETS[0];
    running = true;
    stopRequested = false;
    $('#batStartBtn').hidden = true;
    $('#batStopBtn').hidden = false;

    for (const job of jobs) {
      if (stopRequested) break;
      if (job.status === 'done') continue;
      const spec = resolvePresetForJob(preset, job.kind);
      if (!spec) {
        job.status = 'skip';
        renderQueue();
        continue;
      }
      job.status = 'running';
      job.progress = 0;
      renderQueue();
      try {
        const res = await processOneJob(job, spec);
        job.resultBlob = res.blob;
        job.resultName = res.name;
        job.progress = 1;
        job.status = 'done';
        ctx.recordExport(res.blob.size);
      } catch (err) {
        job.status = 'error';
        job.error = err.message || '执行失败';
      }
      renderQueue();
    }

    running = false;
    $('#batStartBtn').hidden = false;
    $('#batStopBtn').hidden = true;
    renderQueue();
    const okCount = jobs.filter((j) => j.status === 'done').length;
    if (stopRequested) showToast('队列已停止', 'warn');
    else showToast(`队列完成，成功 ${okCount} 项`, 'ok');
  };

  const exportZip = async () => {
    const done = jobs.filter((j) => j.status === 'done' && j.resultBlob);
    if (!done.length) return;
    const used = new Set();
    const entries = [];
    for (const j of done) {
      entries.push({
        name: uniqueFilename(j.resultName, used),
        data: new Uint8Array(await j.resultBlob.arrayBuffer())
      });
    }
    const zip = createZipBlob(entries);
    downloadBlob(zip, 'media_batch_output.zip');
    ctx.recordExport(zip.size);
    showToast(`已打包 ${entries.length} 个文件`, 'ok');
  };

  const bind = (el, ev, fn) => {
    if (!el) return;
    el.addEventListener(ev, fn);
    cleanups.push(() => el.removeEventListener(ev, fn));
  };

  bind($('#batAddBtn'), 'click', () => $('#batFileInput').click());
  bind($('#batDrop'), 'click', () => $('#batFileInput').click());
  bind($('#batFileInput'), 'change', (e) => { addFiles(e.target.files); e.target.value = ''; });
  cleanups.push(bindDropzone($('#batDrop'), addFiles));

  bind($('#batClearBtn'), 'click', () => {
    if (running) return;
    jobs = [];
    renderQueue();
  });
  bind($('#batStartBtn'), 'click', runBatch);
  bind($('#batStopBtn'), 'click', () => {
    stopRequested = true;
    ffmpegManager.terminate('已停止批量任务');
  });
  bind($('#batZipBtn'), 'click', exportZip);

  renderQueue();
  if (initialFiles.length) addFiles(initialFiles);

  return () => {
    stopRequested = true;
    cleanups.forEach((fn) => fn());
  };
}
