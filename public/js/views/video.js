import { icon } from '../core/icons.js';
import {
  VIDEO_OUTPUT_FORMATS,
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
import { buildConcatVideoArgs, buildVideoArgs, formatCommandPreview } from '../core/ffmpeg-args.js';
import { ffmpegManager } from '../core/ffmpeg-client.js';
import { createZipBlob } from '../core/zip.js';
import { bindDropzone, copyText, downloadBlob, showToast } from '../core/ui.js';

export function mountVideo(container, ctx, initialFiles = []) {
  let activeFile = null;
  let activeUrl = '';
  let resultUrl = '';
  let resultBlob = null;
  let resultName = '';
  let duration = 0;
  let videoWidth = 0;
  let videoHeight = 0;
  let startSec = 0;
  let endSec = 0;
  let extraAudioFile = null;
  let subtitleFile = null;
  let fontFile = null;
  let concatFiles = [];
  let frameTimerAbort = false;
  let activeTab = 'edit'; // 'edit' | 'frames' | 'concat'
  let cleanups = [];

  const revoke = (url) => { if (url) URL.revokeObjectURL(url); };

  container.innerHTML = `
    <div class="view-head">
      <div class="view-title-group">
        <h1 class="view-title">视频工坊</h1>
        <div class="subtabs" role="tablist">
          <button type="button" class="subtab is-active" data-vtab="edit">剪辑与转码</button>
          <button type="button" class="subtab" data-vtab="frames">截图与抽帧</button>
          <button type="button" class="subtab" data-vtab="concat">多视频合并</button>
        </div>
      </div>
      <div class="view-actions">
        <button type="button" class="btn btn-secondary" id="vidPickBtn">${icon('upload', 15)}<span>选择视频</span></button>
        <input type="file" id="vidFileInput" accept="video/*,.mkv,.flv,.avi,.ts,.mov,.m4v,.wmv,.gif" hidden>
      </div>
    </div>

    <div class="video-pane" data-panel="edit">
      <div class="split-workspace">
        <div class="stage-col">
          <div class="dropzone stage-empty" id="vidDrop">
            <div class="dropzone-icon">${icon('film', 24)}</div>
            <div class="dropzone-title">拖入视频文件开始剪辑或转格式</div>
            <div class="dropzone-sub">MP4 · WebM · MOV · MKV · AVI · FLV · TS</div>
          </div>

          <div id="vidStage" hidden>
            <div class="media-frame">
              <video id="vidPlayer" controls playsinline preload="metadata"></video>
            </div>
            <div class="file-strip">
              <span class="file-name" id="vidFileName">—</span>
              <span class="file-meta tabular" id="vidMeta">—</span>
              <button type="button" class="btn btn-ghost btn-sm" id="vidSnapBtn">${icon('camera', 14)}<span>截当前帧</span></button>
            </div>

            <div class="timeline-block">
              <div class="filmstrip" id="vidFilmstrip"></div>
              <div class="range-track" id="vidRangeTrack">
                <div class="range-selected" id="vidRangeSelected"></div>
                <input type="range" id="vidRangeStart" min="0" max="100" step="0.05" value="0" aria-label="起点">
                <input type="range" id="vidRangeEnd" min="0" max="100" step="0.05" value="100" aria-label="终点">
              </div>
              <div class="trim-inputs">
                <label class="field-inline">
                  <span>起点</span>
                  <input type="text" id="vidStartInput" class="input tabular" value="00:00:00.000">
                  <button type="button" class="btn btn-ghost btn-xs" id="vidSetStartBtn">设为当前</button>
                </label>
                <label class="field-inline">
                  <span>终点</span>
                  <input type="text" id="vidEndInput" class="input tabular" value="00:00:00.000">
                  <button type="button" class="btn btn-ghost btn-xs" id="vidSetEndBtn">设为当前</button>
                </label>
                <div class="trim-dur tabular">区间 <strong id="vidClipDur">00:00.000</strong></div>
              </div>
            </div>
          </div>

          <div class="progress-panel" id="vidProgressPanel" hidden>
            <div class="progress-top">
              <span id="vidProgressLabel">准备中…</span>
              <span class="tabular" id="vidProgressPct">0%</span>
            </div>
            <div class="progress-bar"><div class="progress-fill" id="vidProgressFill"></div></div>
            <div class="progress-actions">
              <button type="button" class="btn btn-danger btn-sm" id="vidCancelBtn">${icon('x', 14)}<span>取消任务</span></button>
            </div>
          </div>

          <div class="result-panel" id="vidResultPanel" hidden>
            <div class="result-head">
              <span class="result-title">处理完成</span>
              <span class="result-stats tabular" id="vidResultStats">—</span>
            </div>
            <div class="result-preview" id="vidResultPreview"></div>
            <div class="result-actions">
              <button type="button" class="btn btn-primary" id="vidDownloadBtn">${icon('download', 15)}<span>下载结果</span></button>
              <button type="button" class="btn btn-secondary" id="vidCopyCmdBtn">${icon('copy', 15)}<span>复制命令</span></button>
            </div>
          </div>
        </div>

        <aside class="inspector-col">
          <div class="panel-section">
            <h2 class="section-label">输出格式</h2>
            <select id="vidFormat" class="select">
              ${VIDEO_OUTPUT_FORMATS.map((f) => `<option value="${f.id}">${escapeHtml(f.label)}</option>`).join('')}
            </select>
            <label class="toggle-row" id="vidStreamCopyRow">
              <input type="checkbox" id="vidStreamCopy">
              <span>极速无损直剪（不重编码，忽略画面滤镜）</span>
            </label>
            <button type="button" class="btn btn-primary btn-block" id="vidRunBtn">${icon('scissors', 15)}<span>开始处理</span></button>
          </div>

          <div class="panel-section" id="vidVideoParams">
            <h2 class="section-label">画面与编码</h2>
            <div class="form-grid-2">
              <label class="field">
                <span>分辨率</span>
                <select id="vidRes" class="select">
                  <option value="keep">保持原尺寸</option>
                  <option value="2160">2160p (4K)</option>
                  <option value="1080">1080p</option>
                  <option value="720">720p</option>
                  <option value="480">480p</option>
                  <option value="360">360p</option>
                  <option value="custom">自定义</option>
                </select>
              </label>
              <label class="field">
                <span>帧率</span>
                <select id="vidFps" class="select">
                  <option value="keep">保持原帧率</option>
                  <option value="60">60 fps</option>
                  <option value="30">30 fps</option>
                  <option value="25">25 fps</option>
                  <option value="24">24 fps</option>
                  <option value="15">15 fps</option>
                  <option value="12">12 fps</option>
                  <option value="10">10 fps</option>
                </select>
              </label>
            </div>
            <div class="form-grid-2" id="vidCustomSizeRow" hidden>
              <label class="field"><span>宽 px</span><input type="number" id="vidCustomW" class="input tabular" min="64" step="2" value="1280"></label>
              <label class="field"><span>高 px</span><input type="number" id="vidCustomH" class="input tabular" min="64" step="2" value="720"></label>
            </div>
            <div class="form-grid-2" id="vidGifWidthRow" hidden>
              <label class="field"><span>GIF 宽度 px</span><input type="number" id="vidGifWidth" class="input tabular" min="120" max="1280" step="10" value="480"></label>
              <label class="field"><span>GIF 帧率</span><input type="number" id="vidGifFps" class="input tabular" min="4" max="30" value="12"></label>
            </div>
            <label class="field" id="vidCrfRow">
              <span class="label-split"><span>画质（CRF，越小越清晰）</span><strong class="tabular" id="vidCrfVal">23</strong></span>
              <input type="range" id="vidCrf" min="14" max="40" value="23">
            </label>
            <div class="form-grid-2">
              <label class="field">
                <span>编码速度</span>
                <select id="vidPreset" class="select">
                  <option value="ultrafast">极快</option>
                  <option value="veryfast" selected>快速</option>
                  <option value="fast">均衡</option>
                  <option value="medium">高压缩</option>
                </select>
              </label>
              <label class="field">
                <span>目标码率（选填）</span>
                <input type="text" id="vidBitrate" class="input tabular" placeholder="如 1500k">
              </label>
            </div>
          </div>

          <div class="panel-section" id="vidTransformParams">
            <h2 class="section-label">剪辑变换</h2>
            <div class="form-grid-2">
              <label class="field">
                <span>播放倍速</span>
                <select id="vidSpeed" class="select tabular">
                  <option value="0.25">0.25x</option>
                  <option value="0.5">0.5x</option>
                  <option value="0.75">0.75x</option>
                  <option value="1" selected>1.0x</option>
                  <option value="1.25">1.25x</option>
                  <option value="1.5">1.5x</option>
                  <option value="2">2.0x</option>
                  <option value="3">3.0x</option>
                  <option value="4">4.0x</option>
                </select>
              </label>
              <label class="field">
                <span>旋转</span>
                <select id="vidRotate" class="select">
                  <option value="0">不旋转</option>
                  <option value="90">顺时针 90°</option>
                  <option value="180">旋转 180°</option>
                  <option value="270">逆时针 90°</option>
                </select>
              </label>
            </div>
            <div class="check-row">
              <label><input type="checkbox" id="vidFlipH"><span>水平翻转</span></label>
              <label><input type="checkbox" id="vidFlipV"><span>垂直翻转</span></label>
              <label><input type="checkbox" id="vidReverse"><span>倒放</span></label>
              <label><input type="checkbox" id="vidGray"><span>灰度</span></label>
              <label><input type="checkbox" id="vidSharpen"><span>锐化</span></label>
            </div>
            <div class="form-grid-3">
              <label class="field"><span>亮度</span><input type="number" id="vidBright" class="input tabular" min="-0.5" max="0.5" step="0.05" value="0"></label>
              <label class="field"><span>对比</span><input type="number" id="vidContrast" class="input tabular" min="0.5" max="2" step="0.05" value="1"></label>
              <label class="field"><span>饱和</span><input type="number" id="vidSat" class="input tabular" min="0" max="2.5" step="0.1" value="1"></label>
            </div>
            <label class="field">
              <span>画面比例裁切</span>
              <select id="vidCropRatio" class="select">
                <option value="keep">不裁切</option>
                <option value="16:9">居中 16:9</option>
                <option value="9:16">居中 9:16</option>
                <option value="4:3">居中 4:3</option>
                <option value="1:1">居中 1:1</option>
                <option value="3:4">居中 3:4</option>
              </select>
            </label>
          </div>

          <div class="panel-section">
            <h2 class="section-label">音频与淡入淡出</h2>
            <div class="check-row">
              <label><input type="checkbox" id="vidMute"><span>静音 / 去音轨</span></label>
            </div>
            <div class="form-grid-3">
              <label class="field"><span>音量 dB</span><input type="number" id="vidVolDb" class="input tabular" min="-30" max="20" step="0.5" value="0"></label>
              <label class="field"><span>淡入 s</span><input type="number" id="vidFadeIn" class="input tabular" min="0" max="30" step="0.5" value="0"></label>
              <label class="field"><span>淡出 s</span><input type="number" id="vidFadeOut" class="input tabular" min="0" max="30" step="0.5" value="0"></label>
            </div>
            <div class="form-grid-2">
              <label class="field">
                <span>音频码率</span>
                <select id="vidAudioBitrate" class="select tabular">
                  <option value="96k">96k</option>
                  <option value="128k" selected>128k</option>
                  <option value="192k">192k</option>
                  <option value="256k">256k</option>
                  <option value="320k">320k</option>
                </select>
              </label>
              <label class="field">
                <span>采样率</span>
                <select id="vidSampleRate" class="select tabular">
                  <option value="keep">保持</option>
                  <option value="48000">48 kHz</option>
                  <option value="44100">44.1 kHz</option>
                  <option value="24000">24 kHz</option>
                </select>
              </label>
            </div>
            <div class="attach-row">
              <button type="button" class="btn btn-secondary btn-sm" id="vidPickAudioBtn">替换背景音频</button>
              <span class="attach-name" id="vidExtraAudioName">未选择</span>
              <input type="file" id="vidExtraAudioInput" accept="audio/*" hidden>
            </div>
          </div>

          <div class="panel-section">
            <h2 class="section-label">字幕混流</h2>
            <div class="attach-row">
              <button type="button" class="btn btn-secondary btn-sm" id="vidPickSubBtn">挂载字幕</button>
              <span class="attach-name" id="vidSubName">未选择</span>
              <input type="file" id="vidSubInput" accept=".srt,.vtt,.ass,.ssa" hidden>
            </div>
            <div class="form-grid-2" id="vidSubOpts" hidden>
              <label class="field">
                <span>封装方式</span>
                <select id="vidSubMode" class="select">
                  <option value="soft">软字幕封装（无需字体）</option>
                  <option value="burn">硬烧录（需选字体）</option>
                </select>
              </label>
              <label class="field" id="vidFontWrap" hidden>
                <span>字体文件 (.ttf/.otf)</span>
                <button type="button" class="btn btn-secondary btn-sm" id="vidPickFontBtn">选择字体</button>
                <input type="file" id="vidFontInput" accept=".ttf,.otf" hidden>
              </label>
            </div>
          </div>

          <details class="cmd-details">
            <summary>查看 FFmpeg 命令</summary>
            <pre class="code-box" id="vidCmdPreview"></pre>
          </details>
        </aside>
      </div>
    </div>

    <div class="video-pane" data-panel="frames" hidden>
      <div class="split-workspace">
        <div class="stage-col">
          <div class="frame-empty-tip" id="vidFramesHint">先在上方选择视频，即可按间隔批量抽帧并打包为 ZIP（无需加载引擎）。</div>
          <div class="frames-grid" id="vidFramesGrid"></div>
        </div>
        <aside class="inspector-col">
          <div class="panel-section">
            <h2 class="section-label">批量抽帧设置</h2>
            <div class="form-grid-2">
              <label class="field"><span>抽帧间隔 (秒)</span><input type="number" id="frameInterval" class="input tabular" min="0.2" max="60" step="0.5" value="2"></label>
              <label class="field"><span>上限张数</span><input type="number" id="frameMaxCount" class="input tabular" min="2" max="120" value="24"></label>
            </div>
            <label class="field">
              <span>输出格式</span>
              <select id="frameFormat" class="select">
                <option value="png">PNG 无损</option>
                <option value="jpeg" selected>JPEG (88%)</option>
                <option value="webp">WebP (88%)</option>
              </select>
            </label>
            <button type="button" class="btn btn-primary btn-block" id="frameExtractBtn">${icon('camera', 15)}<span>开始批量抽帧</span></button>
            <button type="button" class="btn btn-secondary btn-block" id="frameZipBtn" hidden>${icon('archive', 15)}<span>打包下载 ZIP</span></button>
          </div>
        </aside>
      </div>
    </div>

    <div class="video-pane" data-panel="concat" hidden>
      <div class="split-workspace">
        <div class="stage-col">
          <div class="dropzone" id="concatDrop">
            <div class="dropzone-icon">${icon('layers', 24)}</div>
            <div class="dropzone-title">添加两个以上视频按顺序合并</div>
            <div class="dropzone-sub">可上下调整拼接顺序</div>
            <input type="file" id="concatInput" accept="video/*" multiple hidden>
          </div>
          <div class="queue-list" id="concatList"></div>
          <div class="result-panel" id="concatResultPanel" hidden>
            <div class="result-head">
              <span class="result-title">合并完成</span>
              <span class="result-stats tabular" id="concatResultStats">—</span>
            </div>
            <div class="result-actions">
              <button type="button" class="btn btn-primary" id="concatDownloadBtn">${icon('download', 15)}<span>下载合并视频</span></button>
            </div>
          </div>
        </div>
        <aside class="inspector-col">
          <div class="panel-section">
            <h2 class="section-label">合并参数</h2>
            <label class="toggle-row">
              <input type="checkbox" id="concatCopyMode">
              <span>同编码无损秒拼（分辨率与帧率须一致）</span>
            </label>
            <div class="form-grid-3">
              <label class="field"><span>宽</span><input type="number" id="concatW" class="input tabular" value="1280" step="2"></label>
              <label class="field"><span>高</span><input type="number" id="concatH" class="input tabular" value="720" step="2"></label>
              <label class="field"><span>帧率</span><input type="number" id="concatFps" class="input tabular" value="30"></label>
            </div>
            <button type="button" class="btn btn-primary btn-block" id="concatRunBtn">${icon('layers', 15)}<span>执行合并</span></button>
          </div>
        </aside>
      </div>
    </div>
  `;

  const $ = (sel) => container.querySelector(sel);
  const player = $('#vidPlayer');
  const fileInput = $('#vidFileInput');

  const getCropRect = () => {
    const ratio = $('#vidCropRatio').value;
    if (ratio === 'keep' || !videoWidth || !videoHeight) return null;
    const [rw, rh] = ratio.split(':').map(Number);
    const target = rw / rh;
    const src = videoWidth / videoHeight;
    let w = videoWidth, h = videoHeight, x = 0, y = 0;
    if (src > target) {
      w = Math.floor((videoHeight * target) / 2) * 2;
      x = Math.floor((videoWidth - w) / 2);
    } else {
      h = Math.floor((videoWidth / target) / 2) * 2;
      y = Math.floor((videoHeight - h) / 2);
    }
    return { w, h, x, y };
  };

  const buildCurrentArgs = () => {
    const fmt = $('#vidFormat').value;
    const inExt = activeFile ? (getExtension(activeFile.name) || 'mp4') : 'mp4';
    const inName = `input.${inExt}`;
    const fmtDef = VIDEO_OUTPUT_FORMATS.find((f) => f.id === fmt) || VIDEO_OUTPUT_FORMATS[0];
    const outName = `output.${fmtDef.ext}`;
    const subMode = subtitleFile ? $('#vidSubMode').value : 'none';
    const subExt = subtitleFile ? (getExtension(subtitleFile.name) || 'srt') : 'srt';
    const subName = subtitleFile ? `sub.${subExt}` : null;
    const extraAudioName = extraAudioFile ? `extra.${getExtension(extraAudioFile.name) || 'mp3'}` : null;
    const fontPath = fontFile ? `/fonts/${fontFile.name.replace(/[^\w.\-]/g, '_')}` : null;
    const isGif = fmt === 'gif';

    return {
      inName,
      outName,
      fmtDef,
      extraAudioName,
      subName,
      args: buildVideoArgs({
        inputName: inName,
        outputName: outName,
        format: fmt,
        startSec,
        endSec,
        durationSec: duration,
        streamCopy: $('#vidStreamCopy').checked,
        resolution: isGif ? 'keep' : $('#vidRes').value,
        customWidth: isGif ? Number($('#vidGifWidth').value) : Number($('#vidCustomW').value),
        customHeight: Number($('#vidCustomH').value),
        fps: isGif ? $('#vidGifFps').value : $('#vidFps').value,
        crf: Number($('#vidCrf').value),
        videoBitrate: $('#vidBitrate').value.trim(),
        preset: $('#vidPreset').value,
        speed: Number($('#vidSpeed').value),
        reverse: $('#vidReverse').checked,
        rotate: $('#vidRotate').value,
        flipH: $('#vidFlipH').checked,
        flipV: $('#vidFlipV').checked,
        crop: getCropRect(),
        brightness: Number($('#vidBright').value),
        contrast: Number($('#vidContrast').value),
        saturation: Number($('#vidSat').value),
        grayscale: $('#vidGray').checked,
        sharpen: $('#vidSharpen').checked,
        mute: $('#vidMute').checked,
        volumeDb: Number($('#vidVolDb').value),
        fadeIn: Number($('#vidFadeIn').value),
        fadeOut: Number($('#vidFadeOut').value),
        audioBitrate: $('#vidAudioBitrate').value,
        audioSampleRate: $('#vidSampleRate').value,
        extraAudioInput: extraAudioName,
        replaceAudio: Boolean(extraAudioName),
        subtitleInput: subName,
        subtitleMode: subMode,
        fontPath
      })
    };
  };

  const refreshCommandPreview = () => {
    const { args } = buildCurrentArgs();
    $('#vidCmdPreview').textContent = formatCommandPreview(args);
  };

  const refreshFormatUI = () => {
    const fmt = $('#vidFormat').value;
    const isAudio = ['mp3', 'm4a', 'wav', 'flac', 'ogg'].includes(fmt);
    const isGif = fmt === 'gif';
    $('#vidVideoParams').hidden = isAudio;
    $('#vidTransformParams').hidden = isAudio;
    $('#vidStreamCopyRow').hidden = isAudio || isGif || fmt === 'webp-anim';
    $('#vidGifWidthRow').hidden = !isGif;
    $('#vidCustomSizeRow').hidden = isGif || $('#vidRes').value !== 'custom';
    $('#vidCrfRow').hidden = isGif;
    refreshCommandPreview();
  };

  const syncRangeUI = () => {
    const max = duration || 100;
    $('#vidRangeStart').max = String(max);
    $('#vidRangeEnd').max = String(max);
    $('#vidRangeStart').value = String(startSec);
    $('#vidRangeEnd').value = String(endSec);
    $('#vidStartInput').value = formatFfmpegTime(startSec);
    $('#vidEndInput').value = formatFfmpegTime(endSec);
    $('#vidClipDur').textContent = formatTime(Math.max(0, endSec - startSec));
    const sel = $('#vidRangeSelected');
    const leftPct = max > 0 ? (startSec / max) * 100 : 0;
    const rightPct = max > 0 ? (endSec / max) * 100 : 100;
    sel.style.left = `${leftPct}%`;
    sel.style.width = `${Math.max(0, rightPct - leftPct)}%`;
    refreshCommandPreview();
  };

  const generateFilmstrip = async (file) => {
    const strip = $('#vidFilmstrip');
    strip.innerHTML = '';
    const tempUrl = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.src = tempUrl;
    v.muted = true;
    v.preload = 'auto';
    try {
      await new Promise((res, rej) => {
        v.onloadedmetadata = res;
        v.onerror = rej;
      });
      if (!Number.isFinite(v.duration) || v.duration <= 0) return;
      const slots = 8;
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 90;
      const c2d = canvas.getContext('2d');
      for (let i = 0; i < slots; i += 1) {
        const t = (v.duration * (i + 0.5)) / slots;
        v.currentTime = t;
        await new Promise((res) => {
          const done = () => { v.removeEventListener('seeked', done); res(); };
          v.addEventListener('seeked', done);
          setTimeout(done, 800);
        });
        c2d.drawImage(v, 0, 0, 160, 90);
        const img = document.createElement('img');
        img.src = canvas.toDataURL('image/jpeg', 0.65);
        img.alt = '';
        strip.appendChild(img);
      }
    } catch (_) {
      /* ignore preview errors */
    } finally {
      v.src = '';
      URL.revokeObjectURL(tempUrl);
    }
  };

  const loadVideoFile = (file) => {
    if (!file) return;
    activeFile = file;
    revoke(activeUrl);
    revoke(resultUrl);
    resultBlob = null;
    $('#vidResultPanel').hidden = true;
    activeUrl = URL.createObjectURL(file);
    player.src = activeUrl;
    $('#vidDrop').hidden = true;
    $('#vidStage').hidden = false;
    $('#vidFramesHint').textContent = `当前视频：${file.name}`;
    $('#vidFileName').textContent = file.name;
    $('#vidMeta').textContent = `${formatBytes(file.size)}`;
    player.onloadedmetadata = () => {
      duration = Number.isFinite(player.duration) ? player.duration : 0;
      videoWidth = player.videoWidth;
      videoHeight = player.videoHeight;
      startSec = 0;
      endSec = duration;
      $('#vidMeta').textContent = `${videoWidth}×${videoHeight} · ${formatTime(duration)} · ${formatBytes(file.size)}`;
      syncRangeUI();
      generateFilmstrip(file);
    };
    refreshCommandPreview();
  };

  const setProgress = (label, ratio) => {
    $('#vidProgressPanel').hidden = false;
    $('#vidProgressLabel').textContent = label;
    const pct = Math.max(0, Math.min(100, Math.round(ratio * 100)));
    $('#vidProgressPct').textContent = `${pct}%`;
    $('#vidProgressFill').style.width = `${pct}%`;
  };

  const snapCurrentFrame = async () => {
    if (!activeFile || !player.videoWidth) {
      showToast('请先载入视频', 'warn');
      return;
    }
    const c = document.createElement('canvas');
    c.width = player.videoWidth;
    c.height = player.videoHeight;
    c.getContext('2d').drawImage(player, 0, 0, c.width, c.height);
    c.toBlob((blob) => {
      if (!blob) return;
      const tLabel = formatTime(player.currentTime).replace(/[:.]/g, '-');
      const outName = buildOutputFilename(activeFile.name, 'png', `frame_${tLabel}`);
      downloadBlob(blob, outName);
      ctx.recordExport(blob.size);
      showToast(`已截取 ${tLabel} 画面帧`, 'ok');
    }, 'image/png');
  };

  const runVideoProcess = async () => {
    if (!activeFile) {
      showToast('请先选择视频文件', 'warn');
      return;
    }
    const { inName, outName, fmtDef, extraAudioName, subName, args } = buildCurrentArgs();
    const files = [{ name: inName, file: activeFile }];
    if (extraAudioFile && extraAudioName) files.push({ name: extraAudioName, file: extraAudioFile });
    if (subtitleFile && subName) files.push({ name: subName, file: subtitleFile });
    const needFont = subtitleFile && $('#vidSubMode').value === 'burn' ? fontFile : null;

    $('#vidRunBtn').disabled = true;
    $('#vidResultPanel').hidden = true;
    setProgress('准备引擎…', 0.02);
    try {
      const res = await ffmpegManager.runTask({
        files,
        args,
        outputName: outName,
        fontFile: needFont,
        onStatus: (text, r) => setProgress(text, r),
        onProgress: (r) => setProgress('正在转码与剪辑…', 0.05 + r * 0.93)
      });
      resultBlob = new Blob([res.data], { type: fmtDef.mime || getMimeByExt(fmtDef.ext) });
      resultName = buildOutputFilename(activeFile.name, fmtDef.ext, 'edit');
      revoke(resultUrl);
      resultUrl = URL.createObjectURL(resultBlob);
      $('#vidResultStats').textContent = `${formatBytes(activeFile.size)} → ${formatBytes(resultBlob.size)} (${formatDelta(activeFile.size, resultBlob.size)})`;
      const prev = $('#vidResultPreview');
      if (fmtDef.group === 'video') prev.innerHTML = `<video src="${resultUrl}" controls playsinline></video>`;
      else if (fmtDef.group === 'anim') prev.innerHTML = `<img src="${resultUrl}" alt="导出动图预览">`;
      else prev.innerHTML = `<audio src="${resultUrl}" controls></audio>`;
      $('#vidResultPanel').hidden = false;
      ctx.recordExport(resultBlob.size);
      showToast('视频处理完成', 'ok');
    } catch (err) {
      showToast(err.message || '处理失败', 'error', 4500);
    } finally {
      $('#vidProgressPanel').hidden = true;
      $('#vidRunBtn').disabled = false;
    }
  };

  // Extracted frames storage
  let extractedFrames = [];
  const extractFramesBatch = async () => {
    if (!activeFile) {
      showToast('请先选择视频文件', 'warn');
      return;
    }
    const interval = Math.max(0.2, Number($('#frameInterval').value) || 2);
    const maxCount = Math.max(1, Math.min(120, Number($('#frameMaxCount').value) || 24));
    const fmt = $('#frameFormat').value;
    const mime = fmt === 'png' ? 'image/png' : fmt === 'webp' ? 'image/webp' : 'image/jpeg';
    const ext = fmt === 'jpeg' ? 'jpg' : fmt;
    const grid = $('#vidFramesGrid');
    grid.innerHTML = '';
    extractedFrames = [];
    frameTimerAbort = false;
    $('#frameExtractBtn').disabled = true;
    $('#frameZipBtn').hidden = true;

    const v = document.createElement('video');
    const url = URL.createObjectURL(activeFile);
    v.src = url;
    v.muted = true;
    try {
      await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = rej; });
      const totalDur = v.duration || 0;
      const canvas = document.createElement('canvas');
      canvas.width = v.videoWidth;
      canvas.height = v.videoHeight;
      const c2d = canvas.getContext('2d');
      let t = 0;
      let idx = 1;
      while (t <= totalDur && idx <= maxCount && !frameTimerAbort) {
        v.currentTime = Math.min(totalDur, t);
        await new Promise((res) => {
          const done = () => { v.removeEventListener('seeked', done); res(); };
          v.addEventListener('seeked', done);
          setTimeout(done, 900);
        });
        c2d.drawImage(v, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise((res) => canvas.toBlob(res, mime, 0.88));
        if (blob) {
          const name = `frame_${String(idx).padStart(3, '0')}_${formatTime(t).replace(/[:.]/g, '-')}.${ext}`;
          const bytes = new Uint8Array(await blob.arrayBuffer());
          extractedFrames.push({ name, data: bytes, blobUrl: URL.createObjectURL(blob), time: t });
          const card = document.createElement('div');
          card.className = 'frame-card';
          card.innerHTML = `<img src="${extractedFrames[extractedFrames.length - 1].blobUrl}" alt="${name}"><div class="frame-card-meta tabular"><span>${formatTime(t, false)}</span><button type="button" class="btn-link" data-idx="${extractedFrames.length - 1}">下载</button></div>`;
          card.querySelector('button').addEventListener('click', (e) => {
            const item = extractedFrames[Number(e.currentTarget.dataset.idx)];
            downloadBlob(new Blob([item.data], { type: mime }), item.name);
            ctx.recordExport(item.data.byteLength);
          });
          grid.appendChild(card);
        }
        idx += 1;
        t += interval;
      }
      if (extractedFrames.length) {
        $('#frameZipBtn').hidden = false;
        showToast(`已提取 ${extractedFrames.length} 帧`, 'ok');
      }
    } catch (err) {
      showToast(`抽帧失败：${err.message}`, 'error');
    } finally {
      v.src = '';
      URL.revokeObjectURL(url);
      $('#frameExtractBtn').disabled = false;
    }
  };

  // Multi-video concat list
  const renderConcatList = () => {
    const host = $('#concatList');
    if (!concatFiles.length) { host.innerHTML = ''; return; }
    host.innerHTML = concatFiles.map((f, idx) => `
      <div class="queue-item">
        <span class="queue-idx tabular">${idx + 1}</span>
        <span class="queue-name">${escapeHtml(f.name)}</span>
        <span class="queue-meta tabular">${formatBytes(f.size)}</span>
        <div class="queue-btns">
          <button type="button" class="icon-btn icon-btn-sm" data-move="up" data-i="${idx}" aria-label="上移">${icon('arrowUp', 14)}</button>
          <button type="button" class="icon-btn icon-btn-sm" data-move="down" data-i="${idx}" aria-label="下移">${icon('arrowDown', 14)}</button>
          <button type="button" class="icon-btn icon-btn-sm" data-move="del" data-i="${idx}" aria-label="移除">${icon('trash', 14)}</button>
        </div>
      </div>
    `).join('');
    host.querySelectorAll('[data-move]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const i = Number(btn.dataset.i);
        const op = btn.dataset.move;
        if (op === 'del') concatFiles.splice(i, 1);
        else if (op === 'up' && i > 0) [concatFiles[i - 1], concatFiles[i]] = [concatFiles[i], concatFiles[i - 1]];
        else if (op === 'down' && i < concatFiles.length - 1) [concatFiles[i + 1], concatFiles[i]] = [concatFiles[i], concatFiles[i + 1]];
        renderConcatList();
      });
    });
  };

  let concatBlob = null;
  const runConcat = async () => {
    if (concatFiles.length < 2) {
      showToast('请至少添加 2 个视频', 'warn');
      return;
    }
    const copyMode = $('#concatCopyMode').checked;
    const files = concatFiles.map((f, i) => ({
      name: `c_${i}.${getExtension(f.name) || 'mp4'}`,
      file: f
    }));
    const inputs = files.map((f) => f.name);
    if (copyMode) {
      files.push({ name: 'concat.txt', text: inputs.map((n) => `file '${n}'`).join('\n') });
    }
    const args = buildConcatVideoArgs({
      inputs,
      outputName: 'merged.mp4',
      width: Number($('#concatW').value) || 1280,
      height: Number($('#concatH').value) || 720,
      fps: Number($('#concatFps').value) || 30,
      sameSpecCopy: copyMode
    });
    $('#concatRunBtn').disabled = true;
    $('#concatResultPanel').hidden = true;
    setProgress('准备合并…', 0.04);
    try {
      const res = await ffmpegManager.runTask({
        files,
        args,
        outputName: 'merged.mp4',
        onStatus: (t, r) => setProgress(t, r),
        onProgress: (r) => setProgress('正在合并视频…', 0.05 + r * 0.92)
      });
      concatBlob = new Blob([res.data], { type: 'video/mp4' });
      const totalIn = concatFiles.reduce((s, f) => s + f.size, 0);
      $('#concatResultStats').textContent = `${concatFiles.length} 段 (${formatBytes(totalIn)}) → ${formatBytes(concatBlob.size)}`;
      $('#concatResultPanel').hidden = false;
      ctx.recordExport(concatBlob.size);
      showToast('视频合并完成', 'ok');
    } catch (err) {
      showToast(err.message || '合并失败', 'error', 4500);
    } finally {
      $('#vidProgressPanel').hidden = true;
      $('#concatRunBtn').disabled = false;
    }
  };

  // Wire events
  const bind = (el, ev, fn) => {
    if (!el) return;
    el.addEventListener(ev, fn);
    cleanups.push(() => el.removeEventListener(ev, fn));
  };

  container.querySelectorAll('[data-vtab]').forEach((tab) => {
    bind(tab, 'click', () => {
      activeTab = tab.dataset.vtab;
      container.querySelectorAll('[data-vtab]').forEach((t) => t.classList.toggle('is-active', t === tab));
      container.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== activeTab; });
    });
  });

  bind($('#vidPickBtn'), 'click', () => fileInput.click());
  bind($('#vidDrop'), 'click', () => fileInput.click());
  bind(fileInput, 'change', () => {
    if (fileInput.files?.[0]) loadVideoFile(fileInput.files[0]);
    fileInput.value = '';
  });
  cleanups.push(bindDropzone($('#vidDrop'), (files) => loadVideoFile(files[0])));

  bind($('#vidRangeStart'), 'input', () => {
    const val = Number($('#vidRangeStart').value);
    startSec = Math.min(val, Math.max(0, endSec - 0.1));
    if (duration) player.currentTime = startSec;
    syncRangeUI();
  });
  bind($('#vidRangeEnd'), 'input', () => {
    const val = Number($('#vidRangeEnd').value);
    endSec = Math.max(val, startSec + 0.1);
    if (duration) player.currentTime = endSec;
    syncRangeUI();
  });
  bind($('#vidStartInput'), 'change', () => {
    const parsed = parseTime($('#vidStartInput').value);
    if (Number.isFinite(parsed)) { startSec = Math.max(0, Math.min(parsed, endSec || parsed)); syncRangeUI(); }
  });
  bind($('#vidEndInput'), 'change', () => {
    const parsed = parseTime($('#vidEndInput').value);
    if (Number.isFinite(parsed)) { endSec = Math.max(startSec, duration > 0 ? Math.min(parsed, duration) : parsed); syncRangeUI(); }
  });
  bind($('#vidSetStartBtn'), 'click', () => { startSec = Math.min(player.currentTime, Math.max(0, endSec - 0.05)); syncRangeUI(); });
  bind($('#vidSetEndBtn'), 'click', () => { endSec = Math.max(player.currentTime, startSec + 0.05); syncRangeUI(); });
  bind($('#vidSnapBtn'), 'click', snapCurrentFrame);
  bind($('#vidCrf'), 'input', () => { $('#vidCrfVal').textContent = $('#vidCrf').value; refreshCommandPreview(); });

  const formSelectors = '#vidFormat,#vidStreamCopy,#vidRes,#vidFps,#vidCustomW,#vidCustomH,#vidGifWidth,#vidGifFps,#vidPreset,#vidBitrate,#vidSpeed,#vidRotate,#vidFlipH,#vidFlipV,#vidReverse,#vidGray,#vidSharpen,#vidBright,#vidContrast,#vidSat,#vidCropRatio,#vidMute,#vidVolDb,#vidFadeIn,#vidFadeOut,#vidAudioBitrate,#vidSampleRate,#vidSubMode';
  container.querySelectorAll(formSelectors).forEach((el) => {
    bind(el, 'change', refreshFormatUI);
    bind(el, 'input', refreshFormatUI);
  });

  bind($('#vidPickAudioBtn'), 'click', () => $('#vidExtraAudioInput').click());
  bind($('#vidExtraAudioInput'), 'change', (e) => {
    extraAudioFile = e.target.files?.[0] || null;
    $('#vidExtraAudioName').textContent = extraAudioFile ? extraAudioFile.name : '未选择';
    refreshCommandPreview();
  });

  bind($('#vidPickSubBtn'), 'click', () => $('#vidSubInput').click());
  bind($('#vidSubInput'), 'change', (e) => {
    subtitleFile = e.target.files?.[0] || null;
    $('#vidSubName').textContent = subtitleFile ? subtitleFile.name : '未选择';
    $('#vidSubOpts').hidden = !subtitleFile;
    refreshCommandPreview();
  });
  bind($('#vidSubMode'), 'change', () => {
    $('#vidFontWrap').hidden = $('#vidSubMode').value !== 'burn';
    refreshCommandPreview();
  });
  bind($('#vidPickFontBtn'), 'click', () => $('#vidFontInput').click());
  bind($('#vidFontInput'), 'change', (e) => {
    fontFile = e.target.files?.[0] || null;
    $('#vidPickFontBtn').textContent = fontFile ? fontFile.name.slice(0, 14) : '选择字体';
    refreshCommandPreview();
  });

  bind($('#vidRunBtn'), 'click', runVideoProcess);
  bind($('#vidCancelBtn'), 'click', () => ffmpegManager.terminate());
  bind($('#vidDownloadBtn'), 'click', () => { if (resultBlob) downloadBlob(resultBlob, resultName); });
  bind($('#vidCopyCmdBtn'), 'click', async () => {
    await copyText($('#vidCmdPreview').textContent);
    showToast('已复制 FFmpeg 命令', 'ok');
  });

  bind($('#frameExtractBtn'), 'click', extractFramesBatch);
  bind($('#frameZipBtn'), 'click', () => {
    if (!extractedFrames.length) return;
    const zip = createZipBlob(extractedFrames.map((f) => ({ name: f.name, data: f.data })));
    downloadBlob(zip, buildOutputFilename(activeFile?.name || 'frames', 'zip', 'frames'));
    ctx.recordExport(zip.size);
    showToast('ZIP 打包已下载', 'ok');
  });

  bind($('#concatDrop'), 'click', () => $('#concatInput').click());
  bind($('#concatInput'), 'change', (e) => {
    concatFiles.push(...(e.target.files || []));
    e.target.value = '';
    renderConcatList();
  });
  cleanups.push(bindDropzone($('#concatDrop'), (files) => {
    concatFiles.push(...files);
    renderConcatList();
  }));
  bind($('#concatRunBtn'), 'click', runConcat);
  bind($('#concatDownloadBtn'), 'click', () => { if (concatBlob) downloadBlob(concatBlob, 'merged.mp4'); });

  refreshFormatUI();
  if (initialFiles.length) loadVideoFile(initialFiles[0]);

  return () => {
    frameTimerAbort = true;
    cleanups.forEach((fn) => fn());
    revoke(activeUrl);
    revoke(resultUrl);
    extractedFrames.forEach((f) => revoke(f.blobUrl));
    player.src = '';
  };
}
