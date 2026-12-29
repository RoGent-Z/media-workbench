import { icon } from '../core/icons.js';
import { bindDropzone } from '../core/ui.js';
import { detectMediaKind, formatBytes } from '../core/format.js';
import { ffmpegManager } from '../core/ffmpeg-client.js';

const MODULES = [
  { id: 'video', icon: 'film', name: '视频', spec: '剪辑 · 转码 · 压缩 · GIF · 拼合 · 抽帧' },
  { id: 'audio', icon: 'waveform', name: '音频', spec: '波形裁切 · 转码 · 响度 · 混音 · 标签' },
  { id: 'image', icon: 'image', name: '图片', spec: '批量转码 · 分屏压缩 · 水印 · 拼图 · ICO' },
  { id: 'subtitle', icon: 'subtitles', name: '字幕', spec: 'SRT / VTT / ASS 互转 · 平移 · 预览' },
  { id: 'batch', icon: 'layers', name: '批量', spec: '混合队列转码 · 统一预设 · 打包 ZIP' },
  { id: 'probe', icon: 'terminal', name: '探针', spec: '参数检测 · 哈希 · 自定义命令台' }
];

export function mountHome(container, ctx) {
  const engineSnap = ffmpegManager.snapshot();
  const stats = ctx.getSessionStats();

  container.innerHTML = `
    <section class="home-grid">
      <div class="home-lead">
        <h1 class="display-title">本地多媒体剪辑台</h1>
        <p class="lead-meta">全部文件仅在浏览器内处理，不上传至任何服务器</p>
        <div class="dropzone home-dropzone" id="homeDrop" tabindex="0" role="button" aria-label="选择或拖入多媒体文件">
          <div class="dropzone-icon">${icon('upload', 24)}</div>
          <div class="dropzone-title">拖入文件，自动分配至对应工坊</div>
          <div class="dropzone-sub">视频 · 音频 · 图片 · 字幕 · 多文件批量队列</div>
          <input type="file" id="homeFileInput" multiple hidden>
        </div>
        <div class="home-metrics" aria-label="当前会话状态">
          <div class="metric-cell">
            <span class="metric-label">本机引擎</span>
            <span class="metric-value" id="homeEngineState">${engineSnap.loaded ? '已就绪' : engineSnap.cached ? '已缓存' : '按需加载'}</span>
          </div>
          <div class="metric-cell">
            <span class="metric-label">本次导出</span>
            <span class="metric-value tabular">${stats.exportedCount}</span>
          </div>
          <div class="metric-cell">
            <span class="metric-label">累计输出</span>
            <span class="metric-value tabular">${stats.exportedBytes > 0 ? formatBytes(stats.exportedBytes) : '—'}</span>
          </div>
        </div>
      </div>

      <div class="home-modules" role="list">
        ${MODULES.map((m) => `
          <button type="button" class="module-row" data-nav="${m.id}" role="listitem">
            <span class="module-icon">${icon(m.icon, 18)}</span>
            <span class="module-body">
              <span class="module-name">${m.name}</span>
              <span class="module-spec">${m.spec}</span>
            </span>
            <span class="module-arrow">${icon('chevronRight', 16)}</span>
          </button>
        `).join('')}
      </div>
    </section>

    <section class="format-matrix" aria-label="支持格式概览">
      <div class="matrix-col">
        <h2 class="section-label">视频与动图</h2>
        <p class="matrix-list">MP4 · WebM · MOV · MKV · AVI · FLV · MPEG-TS · GIF · WebP 动图</p>
      </div>
      <div class="matrix-col">
        <h2 class="section-label">音频</h2>
        <p class="matrix-list">MP3 · WAV 16/24-bit · FLAC · M4A (AAC) · OGG · Opus · AIFF</p>
      </div>
      <div class="matrix-col">
        <h2 class="section-label">图片与字幕</h2>
        <p class="matrix-list">WebP · JPEG · PNG · AVIF* · BMP · ICO · SRT · VTT · ASS · LRC</p>
      </div>
    </section>
  `;

  const dropEl = container.querySelector('#homeDrop');
  const fileInput = container.querySelector('#homeFileInput');
  const stateEl = container.querySelector('#homeEngineState');

  const routeFiles = (files) => {
    if (!files.length) return;
    if (files.length > 1) {
      const kinds = new Set(files.map(detectMediaKind));
      if (kinds.size === 1 && kinds.has('image')) {
        ctx.handoff('image', files);
        return;
      }
      ctx.handoff('batch', files);
      return;
    }
    const kind = detectMediaKind(files[0]);
    if (kind === 'video') ctx.handoff('video', files);
    else if (kind === 'audio') ctx.handoff('audio', files);
    else if (kind === 'image') ctx.handoff('image', files);
    else if (kind === 'subtitle') ctx.handoff('subtitle', files);
    else ctx.handoff('probe', files);
  };

  const unbindDrop = bindDropzone(dropEl, routeFiles);
  const onDropClick = () => fileInput.click();
  const onDropKey = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } };
  const onInputChange = () => {
    const files = [...(fileInput.files || [])];
    fileInput.value = '';
    routeFiles(files);
  };
  dropEl.addEventListener('click', onDropClick);
  dropEl.addEventListener('keydown', onDropKey);
  fileInput.addEventListener('change', onInputChange);

  const navBtns = [...container.querySelectorAll('[data-nav]')];
  const onNavClick = (e) => ctx.navigate(e.currentTarget.dataset.nav);
  navBtns.forEach((b) => b.addEventListener('click', onNavClick));

  const unsubEngine = ffmpegManager.onChange((snap) => {
    if (!stateEl) return;
    if (snap.loading) stateEl.textContent = `加载 ${Math.round(snap.progress * 100)}%`;
    else if (snap.loaded) stateEl.textContent = '已就绪';
    else if (snap.cached) stateEl.textContent = '已缓存';
    else stateEl.textContent = '按需加载';
  });

  return () => {
    unbindDrop();
    unsubEngine();
    dropEl.removeEventListener('click', onDropClick);
    dropEl.removeEventListener('keydown', onDropKey);
    fileInput.removeEventListener('change', onInputChange);
    navBtns.forEach((b) => b.removeEventListener('click', onNavClick));
  };
}
