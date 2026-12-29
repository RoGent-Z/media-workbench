import { icon } from '../core/icons.js';
import {
  IMAGE_OUTPUT_FORMATS,
  buildOutputFilename,
  escapeHtml,
  formatBytes,
  formatDelta,
  uniqueFilename
} from '../core/format.js';
import { buildIcoBlob } from '../core/ico.js';
import { encodeAnimatedGif } from '../core/gif-encode.js';
import { createZipBlob } from '../core/zip.js';
import { buildSlideshowArgs } from '../core/ffmpeg-args.js';
import { ffmpegManager } from '../core/ffmpeg-client.js';
import {
  bindDropzone,
  detectAvifEncodeSupport,
  downloadBlob,
  encodeCanvasOutput,
  loadImageElement,
  renderImageWithOptions,
  showToast
} from '../core/ui.js';

export function mountImage(container, ctx, initialFiles = []) {
  const avifOk = detectAvifEncodeSupport();
  let items = []; // { id, file, url, img, width, height }
  let activeIdx = 0;
  let watermarkImg = null;
  let watermarkImgUrl = '';
  let previewUrl = '';
  let previewBlob = null;
  let previewExt = 'webp';
  let previewDims = { w: 0, h: 0 };
  let activeTab = 'edit'; // 'edit' | 'collage' | 'anim'
  let animAudioFile = null;
  let renderSeq = 0;
  let renderTimer = null;
  let nextId = 1;
  let cleanups = [];

  const revoke = (u) => { if (u) URL.revokeObjectURL(u); };

  container.innerHTML = `
    <div class="view-head">
      <div class="view-title-group">
        <h1 class="view-title">图片工坊</h1>
        <div class="subtabs" role="tablist">
          <button type="button" class="subtab is-active" data-itab="edit">转换与精修</button>
          <button type="button" class="subtab" data-itab="collage">拼图合成</button>
          <button type="button" class="subtab" data-itab="anim">动图与幻灯片</button>
        </div>
      </div>
      <div class="view-actions">
        <button type="button" class="btn btn-secondary" id="imgPickBtn">${icon('upload', 15)}<span>添加图片</span></button>
        <input type="file" id="imgFileInput" accept="image/*,.svg,.ico,.bmp,.avif,.webp" multiple hidden>
      </div>
    </div>

    <div class="img-pane" data-panel="edit">
      <div class="split-workspace">
        <div class="stage-col">
          <div class="dropzone stage-empty" id="imgDrop">
            <div class="dropzone-icon">${icon('image', 24)}</div>
            <div class="dropzone-title">拖入单张或多张图片</div>
            <div class="dropzone-sub">WebP · JPEG · PNG · AVIF* · BMP · ICO · SVG · GIF</div>
          </div>

          <div id="imgStage" hidden>
            <div class="compare-stage" id="imgCompare">
              <div class="compare-layer compare-before">
                <img id="imgOrigPreview" alt="原图">
                <span class="compare-tag">原图</span>
              </div>
              <div class="compare-layer compare-after" id="imgAfterWrap">
                <img id="imgOutPreview" alt="处理后">
                <span class="compare-tag">导出</span>
              </div>
              <div class="compare-line" id="imgCompareLine"></div>
              <input type="range" class="compare-slider" id="imgCompareSlider" min="0" max="100" value="50" aria-label="对比原图与输出">
            </div>

            <div class="file-strip">
              <span class="file-name" id="imgActiveName">—</span>
              <span class="file-meta tabular" id="imgActiveStats">—</span>
            </div>

            <div class="thumb-strip" id="imgThumbStrip"></div>
          </div>
        </div>

        <aside class="inspector-col">
          <div class="panel-section">
            <h2 class="section-label">输出格式与压缩</h2>
            <select id="imgFormat" class="select">
              ${IMAGE_OUTPUT_FORMATS.map((f) => {
                const disabled = f.id === 'avif' && !avifOk ? ' disabled' : '';
                const note = f.id === 'avif' && !avifOk ? '（当前浏览器不支持编码）' : '';
                return `<option value="${f.id}"${disabled}>${escapeHtml(f.label + note)}</option>`;
              }).join('')}
            </select>
            <label class="field" id="imgQualityWrap">
              <span class="label-split"><span>压缩质量</span><strong class="tabular" id="imgQualityVal">85%</strong></span>
              <input type="range" id="imgQuality" min="10" max="100" value="85">
            </label>
            <div class="action-stack">
              <button type="button" class="btn btn-primary btn-block" id="imgDownloadOneBtn">${icon('download', 15)}<span>下载当前图片</span></button>
              <button type="button" class="btn btn-secondary btn-block" id="imgDownloadZipBtn">${icon('archive', 15)}<span>批量转换并打包 ZIP</span></button>
            </div>
          </div>

          <div class="panel-section">
            <h2 class="section-label">尺寸裁剪与旋转</h2>
            <div class="form-grid-2">
              <label class="field">
                <span>缩放方式</span>
                <select id="imgResizeMode" class="select">
                  <option value="keep">原尺寸</option>
                  <option value="percent">按百分比</option>
                  <option value="width">指定宽度</option>
                  <option value="height">指定高度</option>
                  <option value="exact">精确宽高</option>
                </select>
              </label>
              <label class="field">
                <span>裁剪比例</span>
                <select id="imgCropRatio" class="select">
                  <option value="free">不裁剪</option>
                  <option value="1:1">1:1</option>
                  <option value="16:9">16:9</option>
                  <option value="9:16">9:16</option>
                  <option value="4:3">4:3</option>
                  <option value="3:4">3:4</option>
                </select>
              </label>
            </div>
            <div class="form-grid-2" id="imgResizeInputs" hidden>
              <label class="field" id="imgScaleWrap"><span>缩放 %</span><input type="number" id="imgScalePct" class="input tabular" min="5" max="400" value="100"></label>
              <label class="field" id="imgWWrap"><span>宽 px</span><input type="number" id="imgTargetW" class="input tabular" min="1" value="1280"></label>
              <label class="field" id="imgHWrap"><span>高 px</span><input type="number" id="imgTargetH" class="input tabular" min="1" value="720"></label>
            </div>
            <div class="form-grid-2">
              <label class="field">
                <span>旋转</span>
                <select id="imgRotate" class="select">
                  <option value="0">0°</option>
                  <option value="90">90°</option>
                  <option value="180">180°</option>
                  <option value="270">270°</option>
                </select>
              </label>
              <label class="field">
                <span>圆角 px</span>
                <input type="number" id="imgRadius" class="input tabular" min="0" max="500" value="0">
              </label>
            </div>
            <div class="check-row">
              <label><input type="checkbox" id="imgFlipH"><span>水平翻转</span></label>
              <label><input type="checkbox" id="imgFlipV"><span>垂直翻转</span></label>
              <label class="inline-color"><span>底色</span><input type="color" id="imgBgColor" value="#ffffff"></label>
            </div>
          </div>

          <div class="panel-section">
            <h2 class="section-label">调色滤镜</h2>
            <div class="form-grid-2">
              <label class="field"><span class="label-split"><span>亮度</span><strong class="tabular" id="imgBrightVal">100</strong></span><input type="range" id="imgBright" min="30" max="200" value="100"></label>
              <label class="field"><span class="label-split"><span>对比</span><strong class="tabular" id="imgContrastVal">100</strong></span><input type="range" id="imgContrast" min="30" max="200" value="100"></label>
              <label class="field"><span class="label-split"><span>饱和</span><strong class="tabular" id="imgSatVal">100</strong></span><input type="range" id="imgSat" min="0" max="250" value="100"></label>
              <label class="field"><span class="label-split"><span>色相</span><strong class="tabular" id="imgHueVal">0°</strong></span><input type="range" id="imgHue" min="-180" max="180" value="0"></label>
            </div>
            <div class="form-grid-2">
              <label class="field"><span class="label-split"><span>模糊 px</span><strong class="tabular" id="imgBlurVal">0</strong></span><input type="range" id="imgBlur" min="0" max="20" step="0.5" value="0"></label>
              <div class="check-row compact">
                <label><input type="checkbox" id="imgGray"><span>灰度</span></label>
                <label><input type="checkbox" id="imgInvert"><span>反色</span></label>
              </div>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" id="imgResetFilterBtn">${icon('refresh', 14)}<span>重置调色</span></button>
          </div>

          <div class="panel-section">
            <h2 class="section-label">水印</h2>
            <label class="field"><span>文字水印</span><input type="text" id="imgWmText" class="input" placeholder="输入水印文字"></label>
            <div class="form-grid-3">
              <label class="field"><span>字号</span><input type="number" id="imgWmSize" class="input tabular" min="10" max="200" value="32"></label>
              <label class="field"><span>透明</span><input type="number" id="imgWmOpacity" class="input tabular" min="0.05" max="1" step="0.05" value="0.45"></label>
              <label class="field"><span>颜色</span><input type="color" id="imgWmColor" value="#ffffff"></label>
            </div>
            <div class="form-grid-2">
              <label class="field">
                <span>位置</span>
                <select id="imgWmPos" class="select">
                  <option value="bottom-right">右下</option>
                  <option value="bottom-left">左下</option>
                  <option value="top-right">右上</option>
                  <option value="top-left">左上</option>
                  <option value="center">居中</option>
                </select>
              </label>
              <label class="toggle-inline wm-tile-row"><input type="checkbox" id="imgWmTile"><span>全图平铺</span></label>
            </div>
            <div class="attach-row">
              <button type="button" class="btn btn-secondary btn-sm" id="imgWmPickBtn">图片水印</button>
              <span class="attach-name" id="imgWmImgName">未选择</span>
              <input type="file" id="imgWmImgInput" accept="image/*" hidden>
            </div>
          </div>
        </aside>
      </div>
    </div>

    <div class="img-pane" data-panel="collage" hidden>
      <div class="split-workspace">
        <div class="stage-col">
          <div class="collage-preview-wrap">
            <canvas id="collageCanvas"></canvas>
          </div>
        </div>
        <aside class="inspector-col">
          <div class="panel-section">
            <h2 class="section-label">拼图布局</h2>
            <select id="colLayout" class="select">
              <option value="horizontal">横向长图拼接</option>
              <option value="vertical">纵向长图拼接</option>
              <option value="grid">网格拼图</option>
            </select>
            <div class="form-grid-3">
              <label class="field"><span>列数</span><input type="number" id="colCols" class="input tabular" min="1" max="8" value="2"></label>
              <label class="field"><span>间距 px</span><input type="number" id="colGap" class="input tabular" min="0" max="100" value="12"></label>
              <label class="field"><span>底色</span><input type="color" id="colBg" value="#f4f1ea"></label>
            </div>
            <button type="button" class="btn btn-primary btn-block" id="colRenderBtn">${icon('layers', 15)}<span>生成拼图</span></button>
            <button type="button" class="btn btn-secondary btn-block" id="colDownloadBtn" hidden>${icon('download', 15)}<span>下载拼图 PNG</span></button>
          </div>
        </aside>
      </div>
    </div>

    <div class="img-pane" data-panel="anim" hidden>
      <div class="split-workspace">
        <div class="stage-col">
          <div id="animPreviewWrap" class="result-preview anim-preview-empty">请先添加 2 张以上图片，再生成 GIF 动图或 MP4 幻灯片。</div>
        </div>
        <aside class="inspector-col">
          <div class="panel-section">
            <h2 class="section-label">动图 / 幻灯片参数</h2>
            <div class="form-grid-2">
              <label class="field"><span>每帧停留 (秒)</span><input type="number" id="animDelay" class="input tabular" min="0.1" max="10" step="0.1" value="0.8"></label>
              <label class="field"><span>输出宽度 px</span><input type="number" id="animWidth" class="input tabular" min="160" max="1920" step="10" value="640"></label>
            </div>
            <div class="attach-row">
              <button type="button" class="btn btn-secondary btn-sm" id="animAudioBtn">配乐 (MP4 用)</button>
              <span class="attach-name" id="animAudioName">无配乐</span>
              <input type="file" id="animAudioInput" accept="audio/*" hidden>
            </div>
            <button type="button" class="btn btn-primary btn-block" id="animGifBtn">${icon('film', 15)}<span>秒转 GIF 动图（免加载引擎）</span></button>
            <button type="button" class="btn btn-secondary btn-block" id="animMp4Btn">${icon('film', 15)}<span>合成 MP4 幻灯片</span></button>
            <button type="button" class="btn btn-secondary btn-block" id="animDownloadBtn" hidden>${icon('download', 15)}<span>下载成品</span></button>
          </div>
        </aside>
      </div>
    </div>
  `;

  const $ = (s) => container.querySelector(s);

  const readOptions = () => ({
    targetFormat: $('#imgFormat').value,
    quality: Number($('#imgQuality').value) / 100,
    resizeMode: $('#imgResizeMode').value,
    scalePercent: Number($('#imgScalePct').value),
    targetWidth: Number($('#imgTargetW').value),
    targetHeight: Number($('#imgTargetH').value),
    rotate: Number($('#imgRotate').value),
    flipH: $('#imgFlipH').checked,
    flipV: $('#imgFlipV').checked,
    cropRatio: $('#imgCropRatio').value,
    brightness: Number($('#imgBright').value),
    contrast: Number($('#imgContrast').value),
    saturate: Number($('#imgSat').value),
    hue: Number($('#imgHue').value),
    grayscale: $('#imgGray').checked,
    invert: $('#imgInvert').checked,
    blur: Number($('#imgBlur').value),
    radius: Number($('#imgRadius').value),
    bgColor: $('#imgBgColor').value,
    watermarkText: $('#imgWmText').value,
    watermarkOpacity: Number($('#imgWmOpacity').value),
    watermarkSize: Number($('#imgWmSize').value),
    watermarkColor: $('#imgWmColor').value,
    watermarkPos: $('#imgWmPos').value,
    watermarkTile: $('#imgWmTile').checked,
    watermarkImg
  });

  const syncResizeVisibility = () => {
    const mode = $('#imgResizeMode').value;
    $('#imgResizeInputs').hidden = mode === 'keep';
    $('#imgScaleWrap').hidden = mode !== 'percent';
    $('#imgWWrap').hidden = mode !== 'width' && mode !== 'exact';
    $('#imgHWrap').hidden = mode !== 'height' && mode !== 'exact';
    const fmt = $('#imgFormat').value;
    $('#imgQualityWrap').hidden = fmt === 'png' || fmt === 'bmp' || fmt === 'ico';
  };

  const renderThumbs = () => {
    const host = $('#imgThumbStrip');
    host.innerHTML = items.map((it, idx) => `
      <div class="thumb-item${idx === activeIdx ? ' is-active' : ''}" data-idx="${idx}">
        <img src="${it.url}" alt="${escapeHtml(it.file.name)}">
        <button type="button" class="thumb-remove" data-del="${idx}" aria-label="移除">${icon('x', 12)}</button>
      </div>
    `).join('');
    host.querySelectorAll('.thumb-item').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('[data-del]')) return;
        activeIdx = Number(el.dataset.idx);
        renderThumbs();
        schedulePreview();
      });
    });
    host.querySelectorAll('[data-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const i = Number(btn.dataset.del);
        revoke(items[i].url);
        items.splice(i, 1);
        if (!items.length) {
          activeIdx = 0;
          $('#imgDrop').hidden = false;
          $('#imgStage').hidden = true;
          return;
        }
        activeIdx = Math.min(activeIdx, items.length - 1);
        renderThumbs();
        schedulePreview();
      });
    });
  };

  const refreshPreviewNow = async () => {
    const current = items[activeIdx];
    if (!current) return;
    const seq = ++renderSeq;
    const opts = readOptions();
    $('#imgOrigPreview').src = current.url;
    try {
      const canvas = await renderImageWithOptions(current.img, opts);
      const out = await encodeCanvasOutput(canvas, opts.targetFormat, opts.quality, buildIcoBlob);
      if (seq !== renderSeq) return;
      revoke(previewUrl);
      previewUrl = URL.createObjectURL(out.blob);
      previewBlob = out.blob;
      previewExt = out.ext;
      previewDims = { w: canvas.width, h: canvas.height };
      $('#imgOutPreview').src = previewUrl;
      $('#imgActiveName').textContent = current.file.name;
      $('#imgActiveStats').textContent = `${current.width}×${current.height} → ${canvas.width}×${canvas.height} · ${formatBytes(current.file.size)} → ${formatBytes(out.blob.size)} (${formatDelta(current.file.size, out.blob.size)})`;
    } catch (err) {
      if (seq === renderSeq) showToast(err.message || '预览失败', 'error');
    }
  };

  const schedulePreview = () => {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(refreshPreviewNow, 80);
  };

  const addFiles = async (fileList) => {
    const list = [...(fileList || [])].filter((f) => f && (f.type.startsWith('image/') || /\.(png|jpe?g|webp|avif|bmp|gif|svg|ico|jfif)$/i.test(f.name)));
    if (!list.length) { showToast('未识别到图片文件', 'warn'); return; }
    for (const file of list) {
      try {
        const loaded = await loadImageElement(file);
        items.push({ id: nextId++, file, ...loaded });
      } catch (err) {
        showToast(`${file.name}：${err.message}`, 'warn');
      }
    }
    if (items.length) {
      $('#imgDrop').hidden = true;
      $('#imgStage').hidden = false;
      activeIdx = Math.min(activeIdx, items.length - 1);
      renderThumbs();
      schedulePreview();
    }
  };

  const exportBatchZip = async () => {
    if (!items.length) { showToast('请先添加图片', 'warn'); return; }
    const opts = readOptions();
    const used = new Set();
    const entries = [];
    $('#imgDownloadZipBtn').disabled = true;
    try {
      for (const it of items) {
        const canvas = await renderImageWithOptions(it.img, opts);
        const out = await encodeCanvasOutput(canvas, opts.targetFormat, opts.quality, buildIcoBlob);
        const outName = uniqueFilename(buildOutputFilename(it.file.name, out.ext), used);
        entries.push({ name: outName, data: new Uint8Array(await out.blob.arrayBuffer()) });
      }
      const zip = createZipBlob(entries);
      downloadBlob(zip, `images_${opts.targetFormat}.zip`);
      ctx.recordExport(zip.size);
      showToast(`已打包 ${entries.length} 张图片`, 'ok');
    } catch (err) {
      showToast(err.message || '批量导出失败', 'error');
    } finally {
      $('#imgDownloadZipBtn').disabled = false;
    }
  };

  let collageBlob = null;
  const generateCollage = () => {
    if (items.length < 2) { showToast('请先添加至少 2 张图片', 'warn'); return; }
    const layout = $('#colLayout').value;
    const cols = Math.max(1, Number($('#colCols').value) || 2);
    const gap = Math.max(0, Number($('#colGap').value) || 0);
    const bg = $('#colBg').value;
    const canvas = $('#collageCanvas');
    const c2d = canvas.getContext('2d');

    if (layout === 'horizontal') {
      const targetH = Math.min(1200, Math.max(...items.map((i) => i.height)));
      const widths = items.map((i) => Math.round((i.width / i.height) * targetH));
      const totalW = widths.reduce((a, b) => a + b, 0) + gap * (items.length + 1);
      canvas.width = totalW;
      canvas.height = targetH + gap * 2;
      c2d.fillStyle = bg;
      c2d.fillRect(0, 0, canvas.width, canvas.height);
      let x = gap;
      items.forEach((it, idx) => {
        c2d.drawImage(it.img, x, gap, widths[idx], targetH);
        x += widths[idx] + gap;
      });
    } else if (layout === 'vertical') {
      const targetW = Math.min(1400, Math.max(...items.map((i) => i.width)));
      const heights = items.map((i) => Math.round((i.height / i.width) * targetW));
      const totalH = heights.reduce((a, b) => a + b, 0) + gap * (items.length + 1);
      canvas.width = targetW + gap * 2;
      canvas.height = totalH;
      c2d.fillStyle = bg;
      c2d.fillRect(0, 0, canvas.width, canvas.height);
      let y = gap;
      items.forEach((it, idx) => {
        c2d.drawImage(it.img, gap, y, targetW, heights[idx]);
        y += heights[idx] + gap;
      });
    } else {
      const rows = Math.ceil(items.length / cols);
      const cellW = 600;
      const cellH = 450;
      canvas.width = cols * cellW + gap * (cols + 1);
      canvas.height = rows * cellH + gap * (rows + 1);
      c2d.fillStyle = bg;
      c2d.fillRect(0, 0, canvas.width, canvas.height);
      items.forEach((it, idx) => {
        const r = Math.floor(idx / cols);
        const c = idx % cols;
        const dx = gap + c * (cellW + gap);
        const dy = gap + r * (cellH + gap);
        // cover crop into cell
        const aspect = it.width / it.height;
        const target = cellW / cellH;
        let sx = 0, sy = 0, sw = it.width, sh = it.height;
        if (aspect > target) { sw = it.height * target; sx = (it.width - sw) / 2; }
        else { sh = it.width / target; sy = (it.height - sh) / 2; }
        c2d.drawImage(it.img, sx, sy, sw, sh, dx, dy, cellW, cellH);
      });
    }

    canvas.toBlob((blob) => {
      if (!blob) return;
      collageBlob = blob;
      $('#colDownloadBtn').hidden = false;
      showToast(`已生成 ${canvas.width}×${canvas.height} 拼图`, 'ok');
    }, 'image/png');
  };

  let animBlob = null;
  let animExt = 'gif';
  let animUrl = '';

  const makeGifLocal = async () => {
    if (items.length < 2) { showToast('请先添加至少 2 张图片', 'warn'); return; }
    const delayMs = Math.max(100, Number($('#animDelay').value) * 1000);
    const width = Math.max(160, Math.min(1280, Number($('#animWidth').value) || 640));
    const aspect = items[0].height / items[0].width;
    const height = Math.max(100, Math.round(width * aspect));
    const c = document.createElement('canvas');
    c.width = width; c.height = height;
    const c2d = c.getContext('2d');
    const frames = [];
    for (const it of items) {
      c2d.fillStyle = '#000000';
      c2d.fillRect(0, 0, width, height);
      const scale = Math.min(width / it.width, height / it.height);
      const dw = it.width * scale;
      const dh = it.height * scale;
      c2d.drawImage(it.img, (width - dw) / 2, (height - dh) / 2, dw, dh);
      frames.push({ rgba: c2d.getImageData(0, 0, width, height).data, delayMs });
    }
    const bytes = encodeAnimatedGif(width, height, frames, 0);
    animBlob = new Blob([bytes], { type: 'image/gif' });
    animExt = 'gif';
    revoke(animUrl);
    animUrl = URL.createObjectURL(animBlob);
    $('#animPreviewWrap').classList.remove('anim-preview-empty');
    $('#animPreviewWrap').innerHTML = `<img src="${animUrl}" alt="GIF 动图预览"><div class="file-meta tabular">${width}×${height} · ${items.length} 帧 · ${formatBytes(animBlob.size)}</div>`;
    $('#animDownloadBtn').hidden = false;
    ctx.recordExport(animBlob.size);
    showToast('GIF 动图已生成', 'ok');
  };

  const makeMp4Slideshow = async () => {
    if (items.length < 2) { showToast('请先添加至少 2 张图片', 'warn'); return; }
    const secPerSlide = Math.max(0.2, Number($('#animDelay').value) || 1);
    const width = Math.floor(Math.max(320, Number($('#animWidth').value) || 1280) / 2) * 2;
    const height = Math.floor((width * 9) / 16 / 2) * 2;
    const files = [];
    const c = document.createElement('canvas');
    c.width = width; c.height = height;
    const c2d = c.getContext('2d');
    for (let i = 0; i < items.length; i += 1) {
      c2d.fillStyle = '#000000';
      c2d.fillRect(0, 0, width, height);
      const it = items[i];
      const s = Math.min(width / it.width, height / it.height);
      c2d.drawImage(it.img, (width - it.width * s) / 2, (height - it.height * s) / 2, it.width * s, it.height * s);
      const pngBlob = await new Promise((res) => c.toBlob(res, 'image/png'));
      files.push({
        name: `slide_${String(i + 1).padStart(4, '0')}.png`,
        data: new Uint8Array(await pngBlob.arrayBuffer())
      });
    }
    const audioName = animAudioFile ? `bgm.${animAudioFile.name.split('.').pop() || 'mp3'}` : null;
    if (animAudioFile && audioName) files.push({ name: audioName, file: animAudioFile });

    const args = buildSlideshowArgs({
      framePattern: 'slide_%04d.png',
      secondsPerSlide: secPerSlide,
      width, height,
      audioInput: audioName,
      outputName: 'slideshow.mp4'
    });
    $('#animMp4Btn').disabled = true;
    showToast('正在合成 MP4 幻灯片…', 'info');
    try {
      const res = await ffmpegManager.runTask({ files, args, outputName: 'slideshow.mp4' });
      animBlob = new Blob([res.data], { type: 'video/mp4' });
      animExt = 'mp4';
      revoke(animUrl);
      animUrl = URL.createObjectURL(animBlob);
      $('#animPreviewWrap').classList.remove('anim-preview-empty');
      $('#animPreviewWrap').innerHTML = `<video src="${animUrl}" controls playsinline></video><div class="file-meta tabular">${width}×${height} · ${formatBytes(animBlob.size)}</div>`;
      $('#animDownloadBtn').hidden = false;
      ctx.recordExport(animBlob.size);
      showToast('MP4 幻灯片合成完成', 'ok');
    } catch (err) {
      showToast(err.message || '合成失败', 'error', 4500);
    } finally {
      $('#animMp4Btn').disabled = false;
    }
  };

  // Wire events
  const bind = (el, ev, fn) => {
    if (!el) return;
    el.addEventListener(ev, fn);
    cleanups.push(() => el.removeEventListener(ev, fn));
  };

  container.querySelectorAll('[data-itab]').forEach((tab) => {
    bind(tab, 'click', () => {
      activeTab = tab.dataset.itab;
      container.querySelectorAll('[data-itab]').forEach((t) => t.classList.toggle('is-active', t === tab));
      container.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== activeTab; });
    });
  });

  bind($('#imgPickBtn'), 'click', () => $('#imgFileInput').click());
  bind($('#imgDrop'), 'click', () => $('#imgFileInput').click());
  bind($('#imgFileInput'), 'change', (e) => { addFiles(e.target.files); e.target.value = ''; });
  cleanups.push(bindDropzone($('#imgDrop'), addFiles));

  bind($('#imgCompareSlider'), 'input', (e) => {
    const pct = Number(e.target.value);
    $('#imgAfterWrap').style.clipPath = `inset(0 0 0 ${pct}%)`;
    $('#imgCompareLine').style.left = `${pct}%`;
  });

  const liveFields = '#imgFormat,#imgQuality,#imgResizeMode,#imgScalePct,#imgTargetW,#imgTargetH,#imgCropRatio,#imgRotate,#imgRadius,#imgFlipH,#imgFlipV,#imgBgColor,#imgBright,#imgContrast,#imgSat,#imgHue,#imgBlur,#imgGray,#imgInvert,#imgWmText,#imgWmSize,#imgWmOpacity,#imgWmColor,#imgWmPos,#imgWmTile';
  container.querySelectorAll(liveFields).forEach((el) => {
    const handler = () => {
      $('#imgQualityVal').textContent = `${$('#imgQuality').value}%`;
      $('#imgBrightVal').textContent = $('#imgBright').value;
      $('#imgContrastVal').textContent = $('#imgContrast').value;
      $('#imgSatVal').textContent = $('#imgSat').value;
      $('#imgHueVal').textContent = `${$('#imgHue').value}°`;
      $('#imgBlurVal').textContent = $('#imgBlur').value;
      syncResizeVisibility();
      schedulePreview();
    };
    bind(el, 'input', handler);
    bind(el, 'change', handler);
  });

  bind($('#imgResetFilterBtn'), 'click', () => {
    $('#imgBright').value = '100';
    $('#imgContrast').value = '100';
    $('#imgSat').value = '100';
    $('#imgHue').value = '0';
    $('#imgBlur').value = '0';
    $('#imgGray').checked = false;
    $('#imgInvert').checked = false;
    $('#imgBrightVal').textContent = '100';
    $('#imgContrastVal').textContent = '100';
    $('#imgSatVal').textContent = '100';
    $('#imgHueVal').textContent = '0°';
    $('#imgBlurVal').textContent = '0';
    schedulePreview();
  });

  bind($('#imgWmPickBtn'), 'click', () => $('#imgWmImgInput').click());
  bind($('#imgWmImgInput'), 'change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const loaded = await loadImageElement(file);
      revoke(watermarkImgUrl);
      watermarkImgUrl = loaded.url;
      watermarkImg = loaded.img;
      $('#imgWmImgName').textContent = file.name;
      schedulePreview();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  bind($('#imgDownloadOneBtn'), 'click', () => {
    const current = items[activeIdx];
    if (!current || !previewBlob) { showToast('请先添加图片', 'warn'); return; }
    downloadBlob(previewBlob, buildOutputFilename(current.file.name, previewExt));
    ctx.recordExport(previewBlob.size);
    showToast(`已下载 ${previewDims.w}×${previewDims.h} ${previewExt.toUpperCase()}`, 'ok');
  });
  bind($('#imgDownloadZipBtn'), 'click', exportBatchZip);

  bind($('#colRenderBtn'), 'click', generateCollage);
  bind($('#colDownloadBtn'), 'click', () => {
    if (!collageBlob) return;
    downloadBlob(collageBlob, 'collage.png');
    ctx.recordExport(collageBlob.size);
  });

  bind($('#animAudioBtn'), 'click', () => $('#animAudioInput').click());
  bind($('#animAudioInput'), 'change', (e) => {
    animAudioFile = e.target.files?.[0] || null;
    $('#animAudioName').textContent = animAudioFile ? animAudioFile.name : '无配乐';
  });
  bind($('#animGifBtn'), 'click', makeGifLocal);
  bind($('#animMp4Btn'), 'click', makeMp4Slideshow);
  bind($('#animDownloadBtn'), 'click', () => {
    if (!animBlob) return;
    downloadBlob(animBlob, `animation.${animExt}`);
  });

  syncResizeVisibility();
  if (initialFiles.length) addFiles(initialFiles);

  return () => {
    clearTimeout(renderTimer);
    cleanups.forEach((fn) => fn());
    items.forEach((it) => revoke(it.url));
    revoke(watermarkImgUrl);
    revoke(previewUrl);
    revoke(animUrl);
  };
}
