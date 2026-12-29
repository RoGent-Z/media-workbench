import { icon } from '../core/icons.js';
import {
  AUDIO_OUTPUT_FORMATS,
  buildOutputFilename,
  escapeHtml,
  formatBytes,
  formatDelta,
  formatFfmpegTime,
  formatTime,
  getExtension,
  getMimeByExt,
  parseTime
} from '../core/format.js';
import { buildAudioArgs, buildConcatAudioArgs, buildMixAudioArgs, formatCommandPreview } from '../core/ffmpeg-args.js';
import { computeAudioStats, encodePcmWav, processChannels } from '../core/wav-encode.js';
import { ffmpegManager } from '../core/ffmpeg-client.js';
import { bindDropzone, downloadBlob, showToast } from '../core/ui.js';

export function mountAudio(container, ctx, initialFiles = []) {
  let activeFile = null;
  let audioBuffer = null;
  let activeUrl = '';
  let resultUrl = '';
  let resultBlob = null;
  let resultName = '';
  let startSec = 0;
  let endSec = 0;
  let audioStats = null;
  let playLoop = false;
  let rafId = 0;
  let activeTab = 'edit'; // 'edit' | 'mix' | 'concat'
  let mixBFile = null;
  let concatFiles = [];
  let cleanups = [];

  const revoke = (u) => { if (u) URL.revokeObjectURL(u); };

  container.innerHTML = `
    <div class="view-head">
      <div class="view-title-group">
        <h1 class="view-title">音频工坊</h1>
        <div class="subtabs" role="tablist">
          <button type="button" class="subtab is-active" data-atab="edit">波形剪辑与转码</button>
          <button type="button" class="subtab" data-atab="mix">双轨混音</button>
          <button type="button" class="subtab" data-atab="concat">多轨拼接</button>
        </div>
      </div>
      <div class="view-actions">
        <button type="button" class="btn btn-secondary" id="audPickBtn">${icon('upload', 15)}<span>选择音频</span></button>
        <input type="file" id="audFileInput" accept="audio/*,video/*" hidden>
      </div>
    </div>

    <div class="aud-pane" data-panel="edit">
      <div class="split-workspace">
        <div class="stage-col">
          <div class="dropzone stage-empty" id="audDrop">
            <div class="dropzone-icon">${icon('waveform', 24)}</div>
            <div class="dropzone-title">拖入音频或视频提取音轨</div>
            <div class="dropzone-sub">MP3 · WAV · FLAC · M4A · OGG · Opus · AIFF</div>
          </div>

          <div id="audStage" hidden>
            <div class="waveform-box">
              <canvas id="audWaveCanvas" width="900" height="190"></canvas>
              <div class="wave-hint tabular" id="audWaveHint">拖动波形选取剪辑区间</div>
            </div>

            <div class="audio-controls-bar">
              <button type="button" class="btn btn-secondary btn-sm" id="audPlaySelBtn">${icon('play', 14)}<span>试听选区</span></button>
              <label class="toggle-inline"><input type="checkbox" id="audLoopCheck"><span>循环</span></label>
              <audio id="audPlayer" controls preload="metadata"></audio>
            </div>

            <div class="trim-inputs">
              <label class="field-inline"><span>起点</span><input type="text" id="audStartInput" class="input tabular" value="00:00:00.000"></label>
              <label class="field-inline"><span>终点</span><input type="text" id="audEndInput" class="input tabular" value="00:00:00.000"></label>
              <div class="trim-dur tabular">选区 <strong id="audClipDur">00:00.000</strong></div>
            </div>

            <div class="stats-strip tabular" id="audStatsStrip"></div>
          </div>

          <div class="progress-panel" id="audProgressPanel" hidden>
            <div class="progress-top"><span id="audProgressLabel">处理中…</span><span class="tabular" id="audProgressPct">0%</span></div>
            <div class="progress-bar"><div class="progress-fill" id="audProgressFill"></div></div>
            <div class="progress-actions"><button type="button" class="btn btn-danger btn-sm" id="audCancelBtn">${icon('x', 14)}<span>取消</span></button></div>
          </div>

          <div class="result-panel" id="audResultPanel" hidden>
            <div class="result-head">
              <span class="result-title">导出完成</span>
              <span class="result-stats tabular" id="audResultStats">—</span>
            </div>
            <div class="result-preview" id="audResultPreview"></div>
            <div class="result-actions">
              <button type="button" class="btn btn-primary" id="audDownloadBtn">${icon('download', 15)}<span>下载音频</span></button>
            </div>
          </div>
        </div>

        <aside class="inspector-col">
          <div class="panel-section">
            <h2 class="section-label">输出格式与规格</h2>
            <select id="audFormat" class="select">
              ${AUDIO_OUTPUT_FORMATS.map((f) => `<option value="${f.id}">${escapeHtml(f.label)}</option>`).join('')}
            </select>
            <div class="form-grid-3">
              <label class="field">
                <span>比特率</span>
                <select id="audBitrate" class="select tabular">
                  <option value="64k">64k</option>
                  <option value="96k">96k</option>
                  <option value="128k">128k</option>
                  <option value="192k" selected>192k</option>
                  <option value="256k">256k</option>
                  <option value="320k">320k</option>
                </select>
              </label>
              <label class="field">
                <span>采样率</span>
                <select id="audSampleRate" class="select tabular">
                  <option value="keep">保持</option>
                  <option value="48000">48k</option>
                  <option value="44100">44.1k</option>
                  <option value="32000">32k</option>
                  <option value="24000">24k</option>
                  <option value="16000">16k</option>
                  <option value="8000">8k</option>
                </select>
              </label>
              <label class="field">
                <span>声道</span>
                <select id="audChannels" class="select">
                  <option value="keep">保持</option>
                  <option value="2">立体声</option>
                  <option value="1">单声道</option>
                </select>
              </label>
            </div>
            <button type="button" class="btn btn-primary btn-block" id="audRunBtn">${icon('scissors', 15)}<span>转换并导出</span></button>
            <button type="button" class="btn btn-secondary btn-block" id="audFastWavBtn">${icon('waveform', 15)}<span>即时导出 WAV（免加载引擎）</span></button>
          </div>

          <div class="panel-section">
            <h2 class="section-label">效果与处理</h2>
            <div class="form-grid-3">
              <label class="field"><span>增益 dB</span><input type="number" id="audVolDb" class="input tabular" min="-30" max="24" step="0.5" value="0"></label>
              <label class="field"><span>淡入 s</span><input type="number" id="audFadeIn" class="input tabular" min="0" max="30" step="0.2" value="0"></label>
              <label class="field"><span>淡出 s</span><input type="number" id="audFadeOut" class="input tabular" min="0" max="30" step="0.2" value="0"></label>
            </div>
            <div class="form-grid-3">
              <label class="field">
                <span>倍速</span>
                <select id="audSpeed" class="select tabular">
                  <option value="0.5">0.5x</option>
                  <option value="0.75">0.75x</option>
                  <option value="1" selected>1.0x</option>
                  <option value="1.25">1.25x</option>
                  <option value="1.5">1.5x</option>
                  <option value="2">2.0x</option>
                </select>
              </label>
              <label class="field"><span>高通 Hz</span><input type="number" id="audHighpass" class="input tabular" min="0" max="2000" step="20" value="0"></label>
              <label class="field"><span>低通 Hz</span><input type="number" id="audLowpass" class="input tabular" min="0" max="20000" step="100" value="0"></label>
            </div>
            <div class="check-row">
              <label><input type="checkbox" id="audNorm"><span>响度归一 (-16 LUFS)</span></label>
              <label><input type="checkbox" id="audReverse"><span>倒放</span></label>
              <label><input type="checkbox" id="audVocalCut"><span>人声削减</span></label>
            </div>
          </div>

          <div class="panel-section">
            <h2 class="section-label">ID3 元数据（选填）</h2>
            <div class="form-grid-2">
              <label class="field"><span>标题</span><input type="text" id="tagTitle" class="input" placeholder="Title"></label>
              <label class="field"><span>艺人</span><input type="text" id="tagArtist" class="input" placeholder="Artist"></label>
              <label class="field"><span>专辑</span><input type="text" id="tagAlbum" class="input" placeholder="Album"></label>
              <label class="field"><span>年份</span><input type="text" id="tagDate" class="input tabular" placeholder="2026"></label>
            </div>
          </div>

          <details class="cmd-details">
            <summary>查看 FFmpeg 命令</summary>
            <pre class="code-box" id="audCmdPreview"></pre>
          </details>
        </aside>
      </div>
    </div>

    <div class="aud-pane" data-panel="mix" hidden>
      <div class="split-workspace">
        <div class="stage-col">
          <div class="panel-card">
            <h2 class="section-label">音轨 A（主音轨）</h2>
            <div class="attach-row">
              <span class="attach-name" id="mixAName">复用上方已加载音频</span>
            </div>
            <label class="field">
              <span class="label-split"><span>音量比例</span><strong class="tabular" id="mixVolAVal">100%</strong></span>
              <input type="range" id="mixVolA" min="0" max="2" step="0.05" value="1">
            </label>
          </div>
          <div class="panel-card">
            <h2 class="section-label">音轨 B（背景音乐）</h2>
            <div class="attach-row">
              <button type="button" class="btn btn-secondary btn-sm" id="mixPickBBtn">选择背景音轨</button>
              <span class="attach-name" id="mixBName">未选择</span>
              <input type="file" id="mixBInput" accept="audio/*" hidden>
            </div>
            <label class="field">
              <span class="label-split"><span>音量比例</span><strong class="tabular" id="mixVolBVal">40%</strong></span>
              <input type="range" id="mixVolB" min="0" max="2" step="0.05" value="0.4">
            </label>
          </div>
        </div>
        <aside class="inspector-col">
          <div class="panel-section">
            <h2 class="section-label">混音输出</h2>
            <select id="mixFormat" class="select">
              <option value="mp3">MP3 (192k)</option>
              <option value="wav">WAV 无损</option>
              <option value="flac">FLAC 无损</option>
              <option value="m4a">M4A (AAC)</option>
            </select>
            <button type="button" class="btn btn-primary btn-block" id="mixRunBtn">${icon('layers', 15)}<span>执行混音</span></button>
          </div>
        </aside>
      </div>
    </div>

    <div class="aud-pane" data-panel="concat" hidden>
      <div class="split-workspace">
        <div class="stage-col">
          <div class="dropzone" id="audConcatDrop">
            <div class="dropzone-icon">${icon('layers', 24)}</div>
            <div class="dropzone-title">添加多段音频顺序拼接</div>
            <div class="dropzone-sub">支持拖拽调整合并列表</div>
            <input type="file" id="audConcatInput" accept="audio/*" multiple hidden>
          </div>
          <div class="queue-list" id="audConcatList"></div>
        </div>
        <aside class="inspector-col">
          <div class="panel-section">
            <h2 class="section-label">拼接输出</h2>
            <select id="audConcatFormat" class="select">
              <option value="mp3">MP3 (192k)</option>
              <option value="wav">WAV 无损</option>
              <option value="flac">FLAC 无损</option>
              <option value="m4a">M4A (AAC)</option>
            </select>
            <button type="button" class="btn btn-primary btn-block" id="audConcatRunBtn">${icon('layers', 15)}<span>合并音频</span></button>
          </div>
        </aside>
      </div>
    </div>
  `;

  const $ = (s) => container.querySelector(s);
  const player = $('#audPlayer');
  const canvas = $('#audWaveCanvas');
  const c2d = canvas.getContext('2d');

  const getThemeColor = (varName, fallback) => {
    const val = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
    return val || fallback;
  };

  const drawWaveform = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(320, Math.round(rect.width || 900));
    const cssH = 190;
    if (canvas.width !== cssW * dpr || canvas.height !== cssH * dpr) {
      canvas.width = cssW * dpr;
      canvas.height = cssH * dpr;
    }
    c2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    c2d.clearRect(0, 0, cssW, cssH);

    const bg = getThemeColor('--surface-alt', '#ece7dc');
    const accent = getThemeColor('--accent', '#9a3b2a');
    const accentSoft = getThemeColor('--accent-soft', 'rgba(154,59,42,0.14)');
    const inkMuted = getThemeColor('--text-muted', '#7c7368');
    const border = getThemeColor('--border', '#dad4c8');

    c2d.fillStyle = bg;
    c2d.fillRect(0, 0, cssW, cssH);

    if (!audioBuffer) return;
    const dur = audioBuffer.duration || 1;
    const selX1 = (startSec / dur) * cssW;
    const selX2 = (endSec / dur) * cssW;

    // Selection shading
    c2d.fillStyle = accentSoft;
    c2d.fillRect(selX1, 0, Math.max(2, selX2 - selX1), cssH);

    // Center line
    c2d.strokeStyle = border;
    c2d.lineWidth = 1;
    c2d.beginPath();
    c2d.moveTo(0, cssH / 2);
    c2d.lineTo(cssW, cssH / 2);
    c2d.stroke();

    // Waveform bars
    const ch0 = audioBuffer.getChannelData(0);
    const ch1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : ch0;
    const step = ch0.length / cssW;
    for (let x = 0; x < cssW; x += 2) {
      const i0 = Math.floor(x * step);
      const i1 = Math.min(ch0.length, Math.floor((x + 2) * step));
      let min = 1, max = -1;
      for (let i = i0; i < i1; i += Math.max(1, Math.floor((i1 - i0) / 16))) {
        const v = (ch0[i] + ch1[i]) * 0.5;
        if (v < min) min = v;
        if (v > max) max = v;
      }
      if (min > max) { min = 0; max = 0; }
      const y1 = (1 - max) * 0.44 * cssH + cssH * 0.06;
      const y2 = (1 - min) * 0.44 * cssH + cssH * 0.06;
      const inSel = x >= selX1 && x <= selX2;
      c2d.fillStyle = inSel ? accent : inkMuted;
      c2d.fillRect(x, y1, 1.5, Math.max(1.5, y2 - y1));
    }

    // Selection edges
    c2d.fillStyle = accent;
    c2d.fillRect(selX1 - 1, 0, 2, cssH);
    c2d.fillRect(selX2 - 1, 0, 2, cssH);

    // Playhead
    if (player.currentTime > 0 && player.currentTime <= dur) {
      const px = (player.currentTime / dur) * cssW;
      c2d.fillStyle = getThemeColor('--text', '#2c2824');
      c2d.fillRect(px, 0, 1.5, cssH);
    }
  };

  const buildCurrentArgs = () => {
    const fmt = $('#audFormat').value;
    const fmtDef = AUDIO_OUTPUT_FORMATS.find((f) => f.id === fmt) || AUDIO_OUTPUT_FORMATS[0];
    const inName = `input.${activeFile ? (getExtension(activeFile.name) || 'mp3') : 'mp3'}`;
    const outName = `output.${fmtDef.ext}`;
    const metadata = {
      title: $('#tagTitle').value,
      artist: $('#tagArtist').value,
      album: $('#tagAlbum').value,
      date: $('#tagDate').value
    };
    return {
      inName,
      outName,
      fmtDef,
      args: buildAudioArgs({
        inputName: inName,
        outputName: outName,
        format: fmt,
        startSec,
        endSec,
        durationSec: audioBuffer?.duration || 0,
        bitrate: $('#audBitrate').value,
        sampleRate: $('#audSampleRate').value,
        channels: $('#audChannels').value,
        volumeDb: Number($('#audVolDb').value),
        normalize: $('#audNorm').checked,
        fadeIn: Number($('#audFadeIn').value),
        fadeOut: Number($('#audFadeOut').value),
        speed: Number($('#audSpeed').value),
        reverse: $('#audReverse').checked,
        highpassHz: Number($('#audHighpass').value),
        lowpassHz: Number($('#audLowpass').value),
        vocalCut: $('#audVocalCut').checked,
        metadata
      })
    };
  };

  const syncSelectionUI = () => {
    $('#audStartInput').value = formatFfmpegTime(startSec);
    $('#audEndInput').value = formatFfmpegTime(endSec);
    $('#audClipDur').textContent = formatTime(Math.max(0, endSec - startSec));
    $('#audCmdPreview').textContent = formatCommandPreview(buildCurrentArgs().args);
    drawWaveform();
  };

  const loadAudioFile = async (file) => {
    if (!file) return;
    activeFile = file;
    $('#mixAName').textContent = file.name;
    revoke(activeUrl);
    revoke(resultUrl);
    resultBlob = null;
    $('#audResultPanel').hidden = true;
    activeUrl = URL.createObjectURL(file);
    player.src = activeUrl;
    $('#audDrop').hidden = true;
    $('#audStage').hidden = false;
    $('#audStatsStrip').innerHTML = `<span>正在解码波形…</span>`;
    audioBuffer = null;

    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      const actx = new Ctx();
      const raw = await file.arrayBuffer();
      audioBuffer = await actx.decodeAudioData(raw);
      await actx.close();
      audioStats = computeAudioStats(audioBuffer);
      startSec = 0;
      endSec = audioBuffer.duration;
      $('#audStatsStrip').innerHTML = `
        <span><strong>${escapeHtml(file.name)}</strong></span>
        <span>${formatTime(audioBuffer.duration)}</span>
        <span>${(audioBuffer.sampleRate / 1000).toFixed(1)} kHz</span>
        <span>${audioBuffer.numberOfChannels} 声道</span>
        <span>峰值 ${audioStats.peakDb.toFixed(1)} dBFS</span>
        <span>RMS ${audioStats.rmsDb.toFixed(1)} dBFS</span>
        <span>${formatBytes(file.size)}</span>
      `;
      syncSelectionUI();
    } catch (_) {
      $('#audStatsStrip').innerHTML = `<span>${escapeHtml(file.name)}</span><span>${formatBytes(file.size)}</span><span>浏览器无法直解波形，仍可用 FFmpeg 转码</span>`;
      startSec = 0;
      endSec = 0;
      syncSelectionUI();
    }
  };

  const setProgress = (label, ratio) => {
    $('#audProgressPanel').hidden = false;
    $('#audProgressLabel').textContent = label;
    const pct = Math.max(0, Math.min(100, Math.round(ratio * 100)));
    $('#audProgressPct').textContent = `${pct}%`;
    $('#audProgressFill').style.width = `${pct}%`;
  };

  const exportFastWav = () => {
    if (!audioBuffer) {
      showToast('请先加载可解码波形的音频文件', 'warn');
      return;
    }
    const bitDepth = $('#audFormat').value === 'wav24' ? 24 : 16;
    const { channels, sampleRate } = processChannels(audioBuffer, {
      startSec,
      endSec,
      gainDb: Number($('#audVolDb').value),
      fadeInSec: Number($('#audFadeIn').value),
      fadeOutSec: Number($('#audFadeOut').value),
      reverse: $('#audReverse').checked,
      mono: $('#audChannels').value === '1'
    });
    const wavBytes = encodePcmWav(channels, sampleRate, bitDepth);
    resultBlob = new Blob([wavBytes], { type: 'audio/wav' });
    resultName = buildOutputFilename(activeFile.name, 'wav', `${bitDepth}bit`);
    revoke(resultUrl);
    resultUrl = URL.createObjectURL(resultBlob);
    $('#audResultStats').textContent = `${formatBytes(activeFile.size)} → ${formatBytes(resultBlob.size)} (${bitDepth}-bit PCM)`;
    $('#audResultPreview').innerHTML = `<audio src="${resultUrl}" controls></audio>`;
    $('#audResultPanel').hidden = false;
    ctx.recordExport(resultBlob.size);
    showToast(`即时导出 ${bitDepth}-bit WAV 完成`, 'ok');
  };

  const runAudioTranscode = async () => {
    if (!activeFile) {
      showToast('请先选择音频文件', 'warn');
      return;
    }
    const { inName, outName, fmtDef, args } = buildCurrentArgs();
    $('#audRunBtn').disabled = true;
    $('#audResultPanel').hidden = true;
    setProgress('准备引擎…', 0.02);
    try {
      const res = await ffmpegManager.runTask({
        files: [{ name: inName, file: activeFile }],
        args,
        outputName: outName,
        onStatus: (t, r) => setProgress(t, r),
        onProgress: (r) => setProgress('正在处理音频…', 0.05 + r * 0.92)
      });
      resultBlob = new Blob([res.data], { type: fmtDef.mime || getMimeByExt(fmtDef.ext) });
      resultName = buildOutputFilename(activeFile.name, fmtDef.ext, 'edit');
      revoke(resultUrl);
      resultUrl = URL.createObjectURL(resultBlob);
      $('#audResultStats').textContent = `${formatBytes(activeFile.size)} → ${formatBytes(resultBlob.size)} (${formatDelta(activeFile.size, resultBlob.size)})`;
      $('#audResultPreview').innerHTML = `<audio src="${resultUrl}" controls></audio>`;
      $('#audResultPanel').hidden = false;
      ctx.recordExport(resultBlob.size);
      showToast('音频处理完成', 'ok');
    } catch (err) {
      showToast(err.message || '导出失败', 'error', 4500);
    } finally {
      $('#audProgressPanel').hidden = true;
      $('#audRunBtn').disabled = false;
    }
  };

  const runMix = async () => {
    if (!activeFile || !mixBFile) {
      showToast('请先准备音轨 A 和背景音轨 B', 'warn');
      return;
    }
    const fmt = $('#mixFormat').value;
    const inA = `a.${getExtension(activeFile.name) || 'mp3'}`;
    const inB = `b.${getExtension(mixBFile.name) || 'mp3'}`;
    const outName = `mixed.${fmt}`;
    const args = buildMixAudioArgs({
      inputA: inA, inputB: inB,
      volA: Number($('#mixVolA').value), volB: Number($('#mixVolB').value),
      outputName: outName, format: fmt
    });
    $('#mixRunBtn').disabled = true;
    setProgress('正在混音…', 0.06);
    try {
      const res = await ffmpegManager.runTask({
        files: [{ name: inA, file: activeFile }, { name: inB, file: mixBFile }],
        args, outputName: outName,
        onStatus: (t, r) => setProgress(t, r),
        onProgress: (r) => setProgress('双轨混音中…', 0.06 + r * 0.9)
      });
      resultBlob = new Blob([res.data], { type: getMimeByExt(fmt) });
      resultName = buildOutputFilename(activeFile.name, fmt, 'mix');
      downloadBlob(resultBlob, resultName);
      ctx.recordExport(resultBlob.size);
      showToast('混音完成并已开始下载', 'ok');
    } catch (err) {
      showToast(err.message || '混音失败', 'error', 4500);
    } finally {
      $('#audProgressPanel').hidden = true;
      $('#mixRunBtn').disabled = false;
    }
  };

  const renderConcatList = () => {
    const host = $('#audConcatList');
    host.innerHTML = concatFiles.map((f, i) => `
      <div class="queue-item">
        <span class="queue-idx tabular">${i + 1}</span>
        <span class="queue-name">${escapeHtml(f.name)}</span>
        <span class="queue-meta tabular">${formatBytes(f.size)}</span>
        <div class="queue-btns">
          <button type="button" class="icon-btn icon-btn-sm" data-ac="up" data-i="${i}">${icon('arrowUp', 14)}</button>
          <button type="button" class="icon-btn icon-btn-sm" data-ac="down" data-i="${i}">${icon('arrowDown', 14)}</button>
          <button type="button" class="icon-btn icon-btn-sm" data-ac="del" data-i="${i}">${icon('trash', 14)}</button>
        </div>
      </div>
    `).join('');
    host.querySelectorAll('[data-ac]').forEach((b) => {
      b.addEventListener('click', () => {
        const i = Number(b.dataset.i);
        const op = b.dataset.ac;
        if (op === 'del') concatFiles.splice(i, 1);
        else if (op === 'up' && i > 0) [concatFiles[i - 1], concatFiles[i]] = [concatFiles[i], concatFiles[i - 1]];
        else if (op === 'down' && i < concatFiles.length - 1) [concatFiles[i + 1], concatFiles[i]] = [concatFiles[i], concatFiles[i + 1]];
        renderConcatList();
      });
    });
  };

  const runAudioConcat = async () => {
    if (concatFiles.length < 2) {
      showToast('请至少添加 2 段音频', 'warn');
      return;
    }
    const fmt = $('#audConcatFormat').value;
    const files = concatFiles.map((f, i) => ({ name: `a_${i}.${getExtension(f.name) || 'mp3'}`, file: f }));
    const args = buildConcatAudioArgs({ inputs: files.map((f) => f.name), outputName: `merged.${fmt}`, format: fmt });
    $('#audConcatRunBtn').disabled = true;
    setProgress('正在拼接音频…', 0.06);
    try {
      const res = await ffmpegManager.runTask({
        files, args, outputName: `merged.${fmt}`,
        onStatus: (t, r) => setProgress(t, r),
        onProgress: (r) => setProgress('合并音轨中…', 0.06 + r * 0.9)
      });
      const blob = new Blob([res.data], { type: getMimeByExt(fmt) });
      downloadBlob(blob, `merged.${fmt}`);
      ctx.recordExport(blob.size);
      showToast('音频合并完成并开始下载', 'ok');
    } catch (err) {
      showToast(err.message || '合并失败', 'error', 4500);
    } finally {
      $('#audProgressPanel').hidden = true;
      $('#audConcatRunBtn').disabled = false;
    }
  };

  // Drag-to-select on waveform
  let dragging = false;
  let dragAnchor = 0;
  const xToTime = (clientX) => {
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    return (audioBuffer?.duration || 0) * ratio;
  };

  const bind = (el, ev, fn) => {
    if (!el) return;
    el.addEventListener(ev, fn);
    cleanups.push(() => el.removeEventListener(ev, fn));
  };

  bind(canvas, 'pointerdown', (e) => {
    if (!audioBuffer) return;
    dragging = true;
    dragAnchor = xToTime(e.clientX);
    startSec = dragAnchor;
    endSec = dragAnchor;
    canvas.setPointerCapture(e.pointerId);
    syncSelectionUI();
  });
  bind(canvas, 'pointermove', (e) => {
    if (!dragging || !audioBuffer) return;
    const t = xToTime(e.clientX);
    startSec = Math.min(dragAnchor, t);
    endSec = Math.max(dragAnchor, t);
    syncSelectionUI();
  });
  bind(canvas, 'pointerup', () => {
    if (!dragging) return;
    dragging = false;
    if (audioBuffer && Math.abs(endSec - startSec) < 0.05) {
      player.currentTime = startSec;
      startSec = 0;
      endSec = audioBuffer.duration;
    }
    syncSelectionUI();
  });

  const tick = () => {
    if (audioBuffer && !player.paused) {
      if (endSec > startSec + 0.05 && player.currentTime >= endSec) {
        if (playLoop) player.currentTime = startSec;
        else player.pause();
      }
      drawWaveform();
    }
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);

  container.querySelectorAll('[data-atab]').forEach((t) => {
    bind(t, 'click', () => {
      activeTab = t.dataset.atab;
      container.querySelectorAll('[data-atab]').forEach((b) => b.classList.toggle('is-active', b === t));
      container.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== activeTab; });
    });
  });

  bind($('#audPickBtn'), 'click', () => $('#audFileInput').click());
  bind($('#audDrop'), 'click', () => $('#audFileInput').click());
  bind($('#audFileInput'), 'change', (e) => {
    if (e.target.files?.[0]) loadAudioFile(e.target.files[0]);
    e.target.value = '';
  });
  cleanups.push(bindDropzone($('#audDrop'), (files) => loadAudioFile(files[0])));

  bind($('#audPlaySelBtn'), 'click', () => {
    if (!activeUrl) return;
    player.currentTime = startSec;
    player.play();
  });
  bind($('#audLoopCheck'), 'change', (e) => { playLoop = e.target.checked; });

  bind($('#audStartInput'), 'change', () => {
    const v = parseTime($('#audStartInput').value);
    if (Number.isFinite(v)) { startSec = Math.max(0, Math.min(v, endSec || v)); syncSelectionUI(); }
  });
  bind($('#audEndInput'), 'change', () => {
    const v = parseTime($('#audEndInput').value);
    if (Number.isFinite(v)) { endSec = Math.max(startSec, audioBuffer ? Math.min(v, audioBuffer.duration) : v); syncSelectionUI(); }
  });

  const cmdFields = '#audFormat,#audBitrate,#audSampleRate,#audChannels,#audVolDb,#audFadeIn,#audFadeOut,#audSpeed,#audHighpass,#audLowpass,#audNorm,#audReverse,#audVocalCut,#tagTitle,#tagArtist,#tagAlbum,#tagDate';
  container.querySelectorAll(cmdFields).forEach((el) => {
    bind(el, 'change', () => { $('#audCmdPreview').textContent = formatCommandPreview(buildCurrentArgs().args); });
    bind(el, 'input', () => { $('#audCmdPreview').textContent = formatCommandPreview(buildCurrentArgs().args); });
  });

  bind($('#audRunBtn'), 'click', runAudioTranscode);
  bind($('#audFastWavBtn'), 'click', exportFastWav);
  bind($('#audCancelBtn'), 'click', () => ffmpegManager.terminate());
  bind($('#audDownloadBtn'), 'click', () => { if (resultBlob) downloadBlob(resultBlob, resultName); });

  bind($('#mixPickBBtn'), 'click', () => $('#mixBInput').click());
  bind($('#mixBInput'), 'change', (e) => {
    mixBFile = e.target.files?.[0] || null;
    $('#mixBName').textContent = mixBFile ? mixBFile.name : '未选择';
  });
  bind($('#mixVolA'), 'input', () => { $('#mixVolAVal').textContent = `${Math.round(Number($('#mixVolA').value) * 100)}%`; });
  bind($('#mixVolB'), 'input', () => { $('#mixVolBVal').textContent = `${Math.round(Number($('#mixVolB').value) * 100)}%`; });
  bind($('#mixRunBtn'), 'click', runMix);

  bind($('#audConcatDrop'), 'click', () => $('#audConcatInput').click());
  bind($('#audConcatInput'), 'change', (e) => {
    concatFiles.push(...(e.target.files || []));
    e.target.value = '';
    renderConcatList();
  });
  cleanups.push(bindDropzone($('#audConcatDrop'), (files) => { concatFiles.push(...files); renderConcatList(); }));
  bind($('#audConcatRunBtn'), 'click', runAudioConcat);

  const onResize = () => drawWaveform();
  window.addEventListener('resize', onResize);
  cleanups.push(() => window.removeEventListener('resize', onResize));

  $('#audCmdPreview').textContent = formatCommandPreview(buildCurrentArgs().args);
  if (initialFiles.length) loadAudioFile(initialFiles[0]);

  return () => {
    cancelAnimationFrame(rafId);
    cleanups.forEach((fn) => fn());
    revoke(activeUrl);
    revoke(resultUrl);
    player.src = '';
  };
}
