export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

export function formatTime(seconds, withMs = true) {
  if (!Number.isFinite(seconds) || seconds < 0) return withMs ? '00:00.000' : '00:00';
  const totalMs = Math.round(seconds * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  const p2 = (n) => String(n).padStart(2, '0');
  const p3 = (n) => String(n).padStart(3, '0');
  const head = h > 0 ? `${p2(h)}:${p2(m)}:${p2(s)}` : `${p2(m)}:${p2(s)}`;
  return withMs ? `${head}.${p3(ms)}` : head;
}

export function formatFfmpegTime(seconds) {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export function parseTime(text) {
  if (typeof text === 'number' && Number.isFinite(text)) return Math.max(0, text);
  const raw = String(text ?? '').trim().replace(',', '.');
  if (!raw) return NaN;
  if (/^\d+(\.\d+)?$/.test(raw)) return Math.max(0, Number(raw));
  const parts = raw.split(':');
  if (parts.length < 2 || parts.length > 3) return NaN;
  let sec = 0;
  for (const part of parts) {
    if (!/^\d+(\.\d+)?$/.test(part.trim())) return NaN;
    sec = sec * 60 + Number(part);
  }
  return Number.isFinite(sec) ? Math.max(0, sec) : NaN;
}

export function formatDelta(originalBytes, outputBytes) {
  if (!Number.isFinite(originalBytes) || originalBytes <= 0 || !Number.isFinite(outputBytes)) {
    return '—';
  }
  const pct = ((outputBytes - originalBytes) / originalBytes) * 100;
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(1)}%`;
}

export function getExtension(filename) {
  const name = String(filename || '');
  const idx = name.lastIndexOf('.');
  if (idx <= 0 || idx === name.length - 1) return '';
  return name.slice(idx + 1).toLowerCase();
}

export function stripExtension(filename) {
  const name = String(filename || 'output');
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name;
}

export function sanitizeBaseName(name) {
  const cleaned = String(name || 'media')
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/, '');
  return cleaned.slice(0, 120) || 'media';
}

export function buildOutputFilename(inputName, targetExt, suffix = '') {
  const base = sanitizeBaseName(stripExtension(inputName));
  const ext = String(targetExt || 'bin').replace(/^\.+/, '').toLowerCase();
  const safeSuffix = suffix ? `_${sanitizeBaseName(suffix)}` : '';
  return `${base}${safeSuffix}.${ext}`;
}

export const VIDEO_EXTS = new Set([
  'mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi', 'flv', 'wmv', 'ts', 'm2ts', 'mts',
  'mpg', 'mpeg', '3gp', 'ogv', 'vob', 'asf', 'rmvb', 'gif'
]);

export const AUDIO_EXTS = new Set([
  'mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg', 'oga', 'opus', 'wma', 'aiff', 'aif',
  'alac', 'ape', 'amr', 'ac3', 'dts', 'mid', 'midi', 'weba'
]);

export const IMAGE_EXTS = new Set([
  'png', 'jpg', 'jpeg', 'webp', 'avif', 'bmp', 'gif', 'svg', 'ico', 'tif', 'tiff',
  'jfif', 'heic', 'heif'
]);

export const SUBTITLE_EXTS = new Set(['srt', 'vtt', 'ass', 'ssa', 'lrc', 'txt']);

export function detectMediaKind(fileOrName) {
  const mime = typeof fileOrName === 'object' && fileOrName?.type ? String(fileOrName.type).toLowerCase() : '';
  const name = typeof fileOrName === 'string' ? fileOrName : fileOrName?.name || '';
  const ext = getExtension(name);
  if (ext === 'gif') return mime.startsWith('video/') ? 'video' : 'image';
  if (SUBTITLE_EXTS.has(ext) && !mime.startsWith('video/') && !mime.startsWith('audio/') && !mime.startsWith('image/')) {
    return 'subtitle';
  }
  if (VIDEO_EXTS.has(ext) || mime.startsWith('video/')) return 'video';
  if (AUDIO_EXTS.has(ext) || mime.startsWith('audio/')) return 'audio';
  if (IMAGE_EXTS.has(ext) || mime.startsWith('image/')) return 'image';
  if (SUBTITLE_EXTS.has(ext) || mime === 'text/vtt') return 'subtitle';
  return 'other';
}

export const KIND_LABELS = {
  video: '视频',
  audio: '音频',
  image: '图片',
  subtitle: '字幕',
  other: '文件'
};

export const VIDEO_OUTPUT_FORMATS = [
  { id: 'mp4', label: 'MP4 (H.264 / AAC)', ext: 'mp4', mime: 'video/mp4', group: 'video' },
  { id: 'webm', label: 'WebM (VP9 / Opus)', ext: 'webm', mime: 'video/webm', group: 'video' },
  { id: 'mov', label: 'MOV (H.264 / AAC)', ext: 'mov', mime: 'video/quicktime', group: 'video' },
  { id: 'mkv', label: 'MKV (H.264 / AAC)', ext: 'mkv', mime: 'video/x-matroska', group: 'video' },
  { id: 'avi', label: 'AVI (MPEG-4 / MP3)', ext: 'avi', mime: 'video/x-msvideo', group: 'video' },
  { id: 'flv', label: 'FLV (H.264 / AAC)', ext: 'flv', mime: 'video/x-flv', group: 'video' },
  { id: 'ts', label: 'MPEG-TS (H.264 / AAC)', ext: 'ts', mime: 'video/mp2t', group: 'video' },
  { id: 'gif', label: 'GIF 动图（调色板）', ext: 'gif', mime: 'image/gif', group: 'anim' },
  { id: 'webp-anim', label: 'WebP 动图', ext: 'webp', mime: 'image/webp', group: 'anim' },
  { id: 'mp3', label: '提取 MP3 音频', ext: 'mp3', mime: 'audio/mpeg', group: 'audio' },
  { id: 'm4a', label: '提取 M4A (AAC)', ext: 'm4a', mime: 'audio/mp4', group: 'audio' },
  { id: 'wav', label: '提取 WAV 无损', ext: 'wav', mime: 'audio/wav', group: 'audio' },
  { id: 'flac', label: '提取 FLAC 无损', ext: 'flac', mime: 'audio/flac', group: 'audio' },
  { id: 'ogg', label: '提取 OGG 音频', ext: 'ogg', mime: 'audio/ogg', group: 'audio' }
];

export const AUDIO_OUTPUT_FORMATS = [
  { id: 'mp3', label: 'MP3', ext: 'mp3', mime: 'audio/mpeg' },
  { id: 'wav', label: 'WAV (16-bit PCM)', ext: 'wav', mime: 'audio/wav' },
  { id: 'wav24', label: 'WAV (24-bit PCM)', ext: 'wav', mime: 'audio/wav' },
  { id: 'flac', label: 'FLAC 无损', ext: 'flac', mime: 'audio/flac' },
  { id: 'm4a', label: 'M4A (AAC)', ext: 'm4a', mime: 'audio/mp4' },
  { id: 'ogg', label: 'OGG (Vorbis)', ext: 'ogg', mime: 'audio/ogg' },
  { id: 'opus', label: 'Opus', ext: 'opus', mime: 'audio/ogg; codecs=opus' },
  { id: 'aiff', label: 'AIFF 无损', ext: 'aiff', mime: 'audio/aiff' }
];

export const IMAGE_OUTPUT_FORMATS = [
  { id: 'webp', label: 'WebP', ext: 'webp', mime: 'image/webp', lossy: true },
  { id: 'jpeg', label: 'JPEG', ext: 'jpg', mime: 'image/jpeg', lossy: true },
  { id: 'png', label: 'PNG', ext: 'png', mime: 'image/png', lossy: false },
  { id: 'avif', label: 'AVIF', ext: 'avif', mime: 'image/avif', lossy: true },
  { id: 'bmp', label: 'BMP', ext: 'bmp', mime: 'image/bmp', lossy: false },
  { id: 'ico', label: 'ICO (多尺寸图标)', ext: 'ico', mime: 'image/x-icon', lossy: false }
];

export function getMimeByExt(ext) {
  const e = String(ext || '').replace(/^\./, '').toLowerCase();
  const map = {
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
    mkv: 'video/x-matroska',
    avi: 'video/x-msvideo',
    flv: 'video/x-flv',
    ts: 'video/mp2t',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    flac: 'audio/flac',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    ogg: 'audio/ogg',
    opus: 'audio/ogg; codecs=opus',
    aiff: 'audio/aiff',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    avif: 'image/avif',
    bmp: 'image/bmp',
    gif: 'image/gif',
    ico: 'image/x-icon',
    svg: 'image/svg+xml',
    srt: 'application/x-subrip; charset=utf-8',
    vtt: 'text/vtt; charset=utf-8',
    ass: 'text/plain; charset=utf-8',
    txt: 'text/plain; charset=utf-8',
    json: 'application/json; charset=utf-8',
    zip: 'application/zip'
  };
  return map[e] || 'application/octet-stream';
}

export function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function uniqueFilename(name, usedSet) {
  if (!usedSet.has(name)) {
    usedSet.add(name);
    return name;
  }
  const ext = getExtension(name);
  const base = stripExtension(name);
  let i = 2;
  while (true) {
    const candidate = ext ? `${base}_${i}.${ext}` : `${base}_${i}`;
    if (!usedSet.has(candidate)) {
      usedSet.add(candidate);
      return candidate;
    }
    i += 1;
  }
}

export const BATCH_PRESETS = [
  { id: 'auto-keep-smart', label: '智能压缩（视频MP4 / 音频MP3 / 图片WebP）', target: 'auto' },
  { id: 'video-mp4-1080', label: '视频转 MP4 (1080p)', kind: 'video', format: 'mp4', height: 1080, crf: 23 },
  { id: 'video-mp4-720', label: '视频转 MP4 (720p)', kind: 'video', format: 'mp4', height: 720, crf: 24 },
  { id: 'video-mp4-480', label: '视频转 MP4 (480p 轻量)', kind: 'video', format: 'mp4', height: 480, crf: 26 },
  { id: 'video-webm-720', label: '视频转 WebM (VP9 720p)', kind: 'video', format: 'webm', height: 720, crf: 32 },
  { id: 'video-gif', label: '视频转 GIF (480px 12fps)', kind: 'video', format: 'gif', width: 480, fps: 12 },
  { id: 'video-to-mp3', label: '视频提取音频 MP3 (192k)', kind: 'video', format: 'mp3', bitrate: '192k' },
  { id: 'audio-mp3-192', label: '音频转 MP3 (192k)', kind: 'audio', format: 'mp3', bitrate: '192k' },
  { id: 'audio-mp3-320', label: '音频转 MP3 (320k)', kind: 'audio', format: 'mp3', bitrate: '320k' },
  { id: 'audio-flac', label: '音频转 FLAC 无损', kind: 'audio', format: 'flac' },
  { id: 'audio-wav', label: '音频转 WAV (16-bit)', kind: 'audio', format: 'wav' },
  { id: 'audio-m4a', label: '音频转 M4A (AAC 192k)', kind: 'audio', format: 'm4a', bitrate: '192k' },
  { id: 'audio-ogg', label: '音频转 OGG (160k)', kind: 'audio', format: 'ogg', bitrate: '160k' },
  { id: 'audio-opus', label: '音频转 Opus (128k)', kind: 'audio', format: 'opus', bitrate: '128k' },
  { id: 'image-webp-82', label: '图片转 WebP (82%)', kind: 'image', format: 'webp', quality: 0.82 },
  { id: 'image-jpeg-85', label: '图片转 JPEG (85%)', kind: 'image', format: 'jpeg', quality: 0.85 },
  { id: 'image-png', label: '图片转 PNG 无损', kind: 'image', format: 'png', quality: 1 },
  { id: 'image-bmp', label: '图片转 BMP', kind: 'image', format: 'bmp', quality: 1 },
  { id: 'image-ico', label: '图片转 ICO 图标包', kind: 'image', format: 'ico', quality: 1 }
];
