import { icon } from '../core/icons.js';
import {
  buildOutputFilename,
  escapeHtml
} from '../core/format.js';
import {
  formatMsSrt,
  parseSubtitles,
  parseTimestampToMs,
  replaceSubtitleText,
  scaleSubtitles,
  serializeSubtitles,
  shiftSubtitles
} from '../core/subtitle-io.js';
import { bindDropzone, copyText, downloadBlob, showToast } from '../core/ui.js';

export function mountSubtitle(container, ctx, initialFiles = []) {
  let filename = 'subtitles.srt';
  let sourceFormat = 'srt';
  let cues = [];
  let videoUrl = '';
  let trackUrl = '';
  let cleanups = [];

  const revoke = (u) => { if (u) URL.revokeObjectURL(u); };

  container.innerHTML = `
    <div class="view-head">
      <div class="view-title-group">
        <h1 class="view-title">字幕工坊</h1>
      </div>
      <div class="view-actions">
        <button type="button" class="btn btn-secondary" id="subPickBtn">${icon('upload', 15)}<span>打开字幕</span></button>
        <button type="button" class="btn btn-secondary" id="subMountVidBtn">${icon('film', 15)}<span>挂载视频预览</span></button>
        <input type="file" id="subFileInput" accept=".srt,.vtt,.ass,.ssa,.lrc,.txt" hidden>
        <input type="file" id="subVidInput" accept="video/*" hidden>
      </div>
    </div>

    <div class="split-workspace">
      <div class="stage-col">
        <div class="dropzone" id="subDrop">
          <div class="dropzone-icon">${icon('subtitles', 24)}</div>
          <div class="dropzone-title">拖入 SRT / VTT / ASS / LRC / TXT 字幕</div>
          <div class="dropzone-sub">也可在下方直接新增条目或粘贴原始文本</div>
        </div>

        <div id="subVideoWrap" class="media-frame" hidden>
          <video id="subPlayer" controls playsinline></video>
        </div>

        <div class="sub-toolbar">
          <span class="file-meta tabular" id="subSummary">共 0 条</span>
          <div class="sub-toolbar-btns">
            <button type="button" class="btn btn-secondary btn-sm" id="subAddRowBtn">${icon('plus', 14)}<span>新增条目</span></button>
            <button type="button" class="btn btn-ghost btn-sm" id="subPasteBtn">粘贴导入</button>
          </div>
        </div>

        <div class="table-wrap">
          <table class="data-table sub-table">
            <thead>
              <tr>
                <th style="width:46px">#</th>
                <th style="width:130px">开始</th>
                <th style="width:130px">结束</th>
                <th>文本</th>
                <th style="width:48px"></th>
              </tr>
            </thead>
            <tbody id="subTableBody"></tbody>
          </table>
        </div>
      </div>

      <aside class="inspector-col">
        <div class="panel-section">
          <h2 class="section-label">格式转换导出</h2>
          <select id="subTargetFormat" class="select">
            <option value="srt">SRT (.srt)</option>
            <option value="vtt">WebVTT (.vtt)</option>
            <option value="ass">ASS (.ass)</option>
            <option value="lrc">LRC 歌词 (.lrc)</option>
            <option value="txt">纯文本 (.txt)</option>
          </select>
          <div class="btn-row">
            <button type="button" class="btn btn-primary" id="subExportBtn">${icon('download', 15)}<span>导出</span></button>
            <button type="button" class="btn btn-secondary" id="subCopyBtn">${icon('copy', 15)}<span>复制</span></button>
          </div>
        </div>

        <div class="panel-section">
          <h2 class="section-label">时间轴整体调整</h2>
          <div class="form-grid-2">
            <label class="field"><span>平移 (ms)</span><input type="number" id="subShiftMs" class="input tabular" step="100" value="500"></label>
            <button type="button" class="btn btn-secondary align-end" id="subShiftBtn">应用平移</button>
          </div>
          <div class="form-grid-2">
            <label class="field"><span>倍速比例</span><input type="number" id="subScaleFactor" class="input tabular" step="0.001" value="1.000"></label>
            <button type="button" class="btn btn-secondary align-end" id="subScaleBtn">应用伸缩</button>
          </div>
        </div>

        <div class="panel-section">
          <h2 class="section-label">批量查找替换</h2>
          <label class="field"><span>查找</span><input type="text" id="subFind" class="input" placeholder="文本或正则"></label>
          <label class="field"><span>替换为</span><input type="text" id="subReplace" class="input" placeholder="新文本"></label>
          <div class="check-row">
            <label><input type="checkbox" id="subCase"><span>区分大小写</span></label>
            <label><input type="checkbox" id="subRegex"><span>正则</span></label>
          </div>
          <button type="button" class="btn btn-secondary btn-block" id="subReplaceBtn">${icon('search', 14)}<span>全部替换</span></button>
        </div>
      </aside>
    </div>

    <div class="modal-backdrop" id="subPasteModal" hidden>
      <div class="modal-card">
        <div class="modal-head">
          <h2>粘贴字幕文本</h2>
          <button type="button" class="icon-btn icon-btn-sm" id="subPasteClose">${icon('x', 16)}</button>
        </div>
        <textarea id="subPasteText" class="textarea" rows="10" placeholder="粘贴 SRT / VTT / ASS / LRC 或按行文本…"></textarea>
        <div class="modal-actions">
          <button type="button" class="btn btn-primary" id="subPasteConfirm">解析导入</button>
        </div>
      </div>
    </div>
  `;

  const $ = (s) => container.querySelector(s);

  const syncTrack = () => {
    const player = $('#subPlayer');
    if (!videoUrl) return;
    [...player.querySelectorAll('track')].forEach((t) => t.remove());
    revoke(trackUrl);
    if (!cues.length) return;
    const vtt = serializeSubtitles(cues, 'vtt');
    trackUrl = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt; charset=utf-8' }));
    const tr = document.createElement('track');
    tr.kind = 'subtitles';
    tr.label = '预览字幕';
    tr.srclang = 'zh';
    tr.src = trackUrl;
    tr.default = true;
    player.appendChild(tr);
  };

  const renderTable = () => {
    const tbody = $('#subTableBody');
    $('#subSummary').textContent = `${filename} · 原格式 ${sourceFormat.toUpperCase()} · 共 ${cues.length} 条`;
    if (!cues.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="table-empty">暂无字幕条目</td></tr>';
      syncTrack();
      return;
    }
    tbody.innerHTML = cues.map((c, idx) => `
      <tr data-row="${idx}">
        <td class="tabular muted">${idx + 1}</td>
        <td><input type="text" class="input input-sm tabular" data-f="start" value="${formatMsSrt(c.startMs)}"></td>
        <td><input type="text" class="input input-sm tabular" data-f="end" value="${formatMsSrt(c.endMs)}"></td>
        <td><input type="text" class="input input-sm" data-f="text" value="${escapeHtml(c.text.replace(/\n/g, ' / '))}"></td>
        <td><button type="button" class="icon-btn icon-btn-sm" data-del="${idx}" aria-label="删除">${icon('trash', 14)}</button></td>
      </tr>
    `).join('');

    tbody.querySelectorAll('input').forEach((inp) => {
      inp.addEventListener('change', (e) => {
        const idx = Number(e.target.closest('tr').dataset.row);
        const field = e.target.dataset.f;
        if (field === 'start') {
          const ms = parseTimestampToMs(e.target.value);
          if (Number.isFinite(ms)) cues[idx].startMs = ms;
        } else if (field === 'end') {
          const ms = parseTimestampToMs(e.target.value);
          if (Number.isFinite(ms)) cues[idx].endMs = Math.max(cues[idx].startMs, ms);
        } else {
          cues[idx].text = e.target.value;
        }
        syncTrack();
      });
    });

    tbody.querySelectorAll('[data-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        cues.splice(Number(btn.dataset.del), 1);
        renderTable();
      });
    });

    syncTrack();
  };

  const loadSubtitleText = (text, name = 'subtitles.srt') => {
    const parsed = parseSubtitles(text, name);
    filename = name;
    sourceFormat = parsed.format;
    cues = parsed.cues;
    $('#subDrop').hidden = cues.length > 0;
    renderTable();
    showToast(`已导入 ${cues.length} 条字幕（${sourceFormat.toUpperCase()}）`, 'ok');
  };

  const loadSubtitleFile = async (file) => {
    if (!file) return;
    const text = await file.text();
    loadSubtitleText(text, file.name);
  };

  const bind = (el, ev, fn) => {
    if (!el) return;
    el.addEventListener(ev, fn);
    cleanups.push(() => el.removeEventListener(ev, fn));
  };

  bind($('#subPickBtn'), 'click', () => $('#subFileInput').click());
  bind($('#subDrop'), 'click', () => $('#subFileInput').click());
  bind($('#subFileInput'), 'change', (e) => {
    if (e.target.files?.[0]) loadSubtitleFile(e.target.files[0]);
    e.target.value = '';
  });
  cleanups.push(bindDropzone($('#subDrop'), (files) => loadSubtitleFile(files[0])));

  bind($('#subMountVidBtn'), 'click', () => $('#subVidInput').click());
  bind($('#subVidInput'), 'change', (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    revoke(videoUrl);
    videoUrl = URL.createObjectURL(f);
    $('#subPlayer').src = videoUrl;
    $('#subVideoWrap').hidden = false;
    syncTrack();
  });

  bind($('#subAddRowBtn'), 'click', () => {
    const lastEnd = cues.length ? cues[cues.length - 1].endMs : 0;
    cues.push({ id: cues.length + 1, startMs: lastEnd + 200, endMs: lastEnd + 2600, text: '' });
    $('#subDrop').hidden = true;
    renderTable();
  });

  bind($('#subPasteBtn'), 'click', () => { $('#subPasteModal').hidden = false; });
  bind($('#subPasteClose'), 'click', () => { $('#subPasteModal').hidden = true; });
  bind($('#subPasteConfirm'), 'click', () => {
    const txt = $('#subPasteText').value;
    if (txt.trim()) loadSubtitleText(txt, 'pasted.srt');
    $('#subPasteModal').hidden = true;
  });

  bind($('#subShiftBtn'), 'click', () => {
    if (!cues.length) return;
    const ms = Number($('#subShiftMs').value) || 0;
    cues = shiftSubtitles(cues, ms);
    renderTable();
    showToast(`已平移 ${ms >= 0 ? '+' : ''}${ms} ms`, 'ok');
  });

  bind($('#subScaleBtn'), 'click', () => {
    if (!cues.length) return;
    const f = Number($('#subScaleFactor').value) || 1;
    cues = scaleSubtitles(cues, f);
    renderTable();
    showToast(`已按 ${f}× 伸缩时间轴`, 'ok');
  });

  bind($('#subReplaceBtn'), 'click', () => {
    const find = $('#subFind').value;
    if (!find) return;
    try {
      const res = replaceSubtitleText(cues, find, $('#subReplace').value, {
        caseSensitive: $('#subCase').checked,
        useRegex: $('#subRegex').checked
      });
      cues = res.cues;
      renderTable();
      showToast(`已替换 ${res.count} 处`, 'ok');
    } catch (err) {
      showToast(`正则语法错误：${err.message}`, 'error');
    }
  });

  bind($('#subExportBtn'), 'click', () => {
    if (!cues.length) { showToast('暂无字幕可导出', 'warn'); return; }
    const fmt = $('#subTargetFormat').value;
    const content = serializeSubtitles(cues, fmt);
    const outName = buildOutputFilename(filename, fmt);
    const blob = new Blob([content], { type: 'text/plain; charset=utf-8' });
    downloadBlob(blob, outName);
    ctx.recordExport(blob.size);
    showToast(`已导出 ${outName}`, 'ok');
  });

  bind($('#subCopyBtn'), 'click', async () => {
    if (!cues.length) return;
    const fmt = $('#subTargetFormat').value;
    await copyText(serializeSubtitles(cues, fmt));
    showToast(`已复制 ${fmt.toUpperCase()} 内容`, 'ok');
  });

  renderTable();
  if (initialFiles.length) loadSubtitleFile(initialFiles[0]);

  return () => {
    cleanups.forEach((fn) => fn());
    revoke(videoUrl);
    revoke(trackUrl);
  };
}
