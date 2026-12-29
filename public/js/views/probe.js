import { icon } from '../core/icons.js';
import {
  KIND_LABELS,
  escapeHtml,
  formatBytes,
  formatTime,
  getMimeByExt
} from '../core/format.js';
import { tokenizeCommand } from '../core/ffmpeg-args.js';
import { ffmpegManager } from '../core/ffmpeg-client.js';
import { formatFfmpegRawSummary, inspectNative, sha256Hex, summarizeFfprobe } from '../core/probe.js';
import { bindDropzone, copyText, downloadBlob, showToast } from '../core/ui.js';

export function mountProbe(container, ctx, initialFiles = []) {
  let activeFile = null;
  let nativeReport = null;
  let probeJson = null;
  let sha256 = '';
  let cliFiles = [];
  let cliOutBlob = null;
  let cliOutName = '';
  let cleanups = [];

  container.innerHTML = `
    <div class="view-head">
      <div class="view-title-group">
        <h1 class="view-title">探针与命令台</h1>
      </div>
      <div class="view-actions">
        <button type="button" class="btn btn-secondary" id="prbPickBtn">${icon('upload', 15)}<span>选择文件</span></button>
        <input type="file" id="prbFileInput" hidden>
      </div>
    </div>

    <div class="split-workspace">
      <div class="stage-col">
        <div class="dropzone" id="prbDrop">
          <div class="dropzone-icon">${icon('info', 24)}</div>
          <div class="dropzone-title">拖入任意文件查看参数与 SHA-256</div>
          <div class="dropzone-sub">支持一键调用 ffprobe 深度检测容器与流编码</div>
        </div>

        <div id="prbResult" hidden>
          <div class="panel-card">
            <div class="card-head-row">
              <h2 class="section-label">基础信息</h2>
              <div class="btn-row">
                <button type="button" class="btn btn-secondary btn-sm" id="prbDeepBtn">${icon('terminal', 14)}<span>深度检测 (ffprobe)</span></button>
                <button type="button" class="btn btn-ghost btn-sm" id="prbJsonBtn">${icon('download', 14)}<span>导出 JSON</span></button>
              </div>
            </div>
            <table class="data-table kv-table" id="prbNativeTable"></table>
          </div>

          <div class="panel-card" id="prbDeepCard" hidden>
            <h2 class="section-label">ffprobe 流与容器报告</h2>
            <table class="data-table kv-table" id="prbDeepTable"></table>
            <pre class="code-box" id="prbRawLog" hidden></pre>
          </div>
        </div>
      </div>

      <aside class="inspector-col">
        <div class="panel-section">
          <h2 class="section-label">自定义 FFmpeg 命令台</h2>
          <div class="attach-row">
            <button type="button" class="btn btn-secondary btn-sm" id="cliAddFilesBtn">${icon('plus', 14)}<span>挂载输入文件</span></button>
            <span class="attach-name" id="cliFileCount">0 个文件</span>
            <input type="file" id="cliFilesInput" multiple hidden>
          </div>
          <div class="cli-file-list" id="cliFileList"></div>
          <label class="field">
            <span>参数（不含开头的 ffmpeg）</span>
            <textarea id="cliArgs" class="textarea code-font" rows="4" placeholder="-i input.mp4 -vf scale=720:-2 -c:v libx264 -crf 24 output.mp4">-i input.mp4 -c:v libx264 -preset veryfast -crf 24 output.mp4</textarea>
          </label>
          <label class="field">
            <span>输出文件名（须与参数一致）</span>
            <input type="text" id="cliOutName" class="input code-font" value="output.mp4">
          </label>
          <div class="btn-row">
            <button type="button" class="btn btn-primary" id="cliRunBtn">${icon('play', 14)}<span>执行命令</span></button>
            <button type="button" class="btn btn-danger" id="cliStopBtn" hidden>${icon('x', 14)}<span>停止</span></button>
          </div>
          <button type="button" class="btn btn-secondary btn-block" id="cliDlBtn" hidden>${icon('download', 15)}<span>下载输出文件</span></button>
          <div class="cli-log-head">
            <span class="section-label">执行日志</span>
            <button type="button" class="btn-link" id="cliCopyLogBtn">复制</button>
          </div>
          <pre class="code-box cli-log" id="cliLog">等待执行…</pre>
        </div>
      </aside>
    </div>
  `;

  const $ = (s) => container.querySelector(s);

  const renderNativeTable = () => {
    const r = nativeReport;
    if (!r) return;
    const rows = [
      ['文件名', r.name],
      ['识别类型', KIND_LABELS[r.kind] || '文件'],
      ['扩展名 / MIME', `${r.ext} · ${r.mime}`],
      ['文件体积', `${r.sizeText} (${r.size.toLocaleString()} B)`],
      ['修改时间', r.lastModified],
      ['SHA-256', sha256 || '计算中…']
    ];
    if (r.media) {
      if (r.media.width && r.media.height) rows.push(['画面尺寸', `${r.media.width}×${r.media.height}`]);
      if (r.media.duration) rows.push(['时长', formatTime(r.media.duration)]);
      if (r.media.estimatedBitrateKbps) rows.push(['估算总码率', `${r.media.estimatedBitrateKbps} kbps`]);
      if (r.media.sampleRate) rows.push(['采样率 / 声道', `${r.media.sampleRate} Hz · ${r.media.channels} 声道`]);
      if (Number.isFinite(r.media.peakDb)) rows.push(['峰值 / RMS', `${r.media.peakDb.toFixed(1)} / ${r.media.rmsDb.toFixed(1)} dBFS`]);
      if (r.media.lines != null) rows.push(['行数 / 字符数', `${r.media.lines} / ${r.media.chars}`]);
    }
    $('#prbNativeTable').innerHTML = rows.map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td class="tabular break-all">${escapeHtml(String(v))}</td></tr>`).join('');
  };

  const loadFile = async (file) => {
    if (!file) return;
    activeFile = file;
    probeJson = null;
    sha256 = '';
    $('#prbDrop').hidden = true;
    $('#prbResult').hidden = false;
    $('#prbDeepCard').hidden = true;
    nativeReport = await inspectNative(file);
    renderNativeTable();
    sha256 = await sha256Hex(file);
    renderNativeTable();
    // Auto-mount into command console if empty
    if (!cliFiles.length) {
      cliFiles.push(file);
      renderCliFiles();
      $('#cliArgs').value = `-i "${file.name}" -c:v libx264 -preset veryfast -crf 24 output.mp4`;
    }
  };

  const runDeepProbe = async () => {
    if (!activeFile) return;
    $('#prbDeepBtn').disabled = true;
    showToast('正在运行 ffprobe…', 'info');
    try {
      const res = await ffmpegManager.probeFile(activeFile);
      $('#prbDeepCard').hidden = false;
      if (res.json) {
        probeJson = res.json;
        const rows = summarizeFfprobe(res.json);
        $('#prbDeepTable').hidden = false;
        $('#prbDeepTable').innerHTML = rows.map((r) => `<tr><th>${escapeHtml(r.label)}</th><td class="tabular">${escapeHtml(r.value)}</td></tr>`).join('');
        $('#prbRawLog').hidden = true;
      } else {
        probeJson = null;
        $('#prbDeepTable').hidden = true;
        $('#prbRawLog').hidden = false;
        $('#prbRawLog').textContent = formatFfmpegRawSummary(res.rawLog) || res.rawLog || '无输出';
      }
      showToast('深度检测完成', 'ok');
    } catch (err) {
      showToast(err.message || '检测失败', 'error', 4500);
    } finally {
      $('#prbDeepBtn').disabled = false;
    }
  };

  const renderCliFiles = () => {
    $('#cliFileCount').textContent = `${cliFiles.length} 个文件`;
    $('#cliFileList').innerHTML = cliFiles.map((f, i) => `
      <span class="chip">${escapeHtml(f.name)}<button type="button" data-cdel="${i}" aria-label="移除">${icon('x', 11)}</button></span>
    `).join('');
    $('#cliFileList').querySelectorAll('[data-cdel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        cliFiles.splice(Number(btn.dataset.cdel), 1);
        renderCliFiles();
      });
    });
  };

  const runCli = async () => {
    const raw = $('#cliArgs').value.trim();
    const outName = $('#cliOutName').value.trim();
    if (!raw) { showToast('请输入 FFmpeg 参数', 'warn'); return; }
    const args = tokenizeCommand(raw);
    if (args[0] === 'ffmpeg') args.shift();
    $('#cliRunBtn').hidden = true;
    $('#cliStopBtn').hidden = false;
    $('#cliDlBtn').hidden = true;
    $('#cliLog').textContent = '执行中…';
    try {
      const files = cliFiles.map((f) => ({ name: f.name, file: f }));
      const res = await ffmpegManager.runTask({
        files,
        args,
        outputName: outName || undefined
      });
      $('#cliLog').textContent = res.logs.slice(-60).join('\n') || '执行完成（退出码 0）';
      if (res.data && outName) {
        const ext = outName.split('.').pop();
        cliOutBlob = new Blob([res.data], { type: getMimeByExt(ext) });
        cliOutName = outName;
        $('#cliDlBtn').hidden = false;
        ctx.recordExport(cliOutBlob.size);
      }
      showToast('命令执行成功', 'ok');
    } catch (err) {
      $('#cliLog').textContent = ffmpegManager.lastRunLogs.slice(-60).join('\n') || err.message;
      showToast(err.message || '执行失败', 'error', 4500);
    } finally {
      $('#cliRunBtn').hidden = false;
      $('#cliStopBtn').hidden = true;
    }
  };

  const bind = (el, ev, fn) => {
    if (!el) return;
    el.addEventListener(ev, fn);
    cleanups.push(() => el.removeEventListener(ev, fn));
  };

  bind($('#prbPickBtn'), 'click', () => $('#prbFileInput').click());
  bind($('#prbDrop'), 'click', () => $('#prbFileInput').click());
  bind($('#prbFileInput'), 'change', (e) => {
    if (e.target.files?.[0]) loadFile(e.target.files[0]);
    e.target.value = '';
  });
  cleanups.push(bindDropzone($('#prbDrop'), (files) => loadFile(files[0])));

  bind($('#prbDeepBtn'), 'click', runDeepProbe);
  bind($('#prbJsonBtn'), 'click', () => {
    if (!nativeReport) return;
    const payload = { native: nativeReport, sha256, ffprobe: probeJson };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json; charset=utf-8' });
    downloadBlob(blob, `${nativeReport.name}.probe.json`);
  });

  bind($('#cliAddFilesBtn'), 'click', () => $('#cliFilesInput').click());
  bind($('#cliFilesInput'), 'change', (e) => {
    cliFiles.push(...(e.target.files || []));
    e.target.value = '';
    renderCliFiles();
  });
  bind($('#cliRunBtn'), 'click', runCli);
  bind($('#cliStopBtn'), 'click', () => ffmpegManager.terminate());
  bind($('#cliDlBtn'), 'click', () => { if (cliOutBlob) downloadBlob(cliOutBlob, cliOutName); });
  bind($('#cliCopyLogBtn'), 'click', async () => {
    await copyText($('#cliLog').textContent);
    showToast('已复制日志', 'ok');
  });

  if (initialFiles.length) loadFile(initialFiles[0]);

  return () => {
    cleanups.forEach((fn) => fn());
  };
}
