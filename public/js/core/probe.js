// Native browser media metadata reader & SHA-256 calculator.
import { detectMediaKind, formatBytes, formatTime, getExtension } from './format.js';
import { computeAudioStats } from './wav-encode.js';

export async function sha256Hex(file) {
  if (!crypto?.subtle) return '浏览器不支持 SubtleCrypto';
  const buf = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function readImageMeta(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function readVideoMeta(url) {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    const cleanup = () => { v.src = ''; };
    const timer = setTimeout(() => { cleanup(); resolve(null); }, 6000);
    v.onloadedmetadata = () => {
      clearTimeout(timer);
      const data = {
        width: v.videoWidth,
        height: v.videoHeight,
        duration: Number.isFinite(v.duration) ? v.duration : 0
      };
      cleanup();
      resolve(data);
    };
    v.onerror = () => { clearTimeout(timer); cleanup(); resolve(null); };
    v.src = url;
  });
}

async function readAudioMeta(file) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  let ctx = null;
  try {
    ctx = new Ctx();
    const buf = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(buf);
    const stats = computeAudioStats(decoded);
    return {
      duration: decoded.duration,
      sampleRate: decoded.sampleRate,
      channels: decoded.numberOfChannels,
      peakDb: stats.peakDb,
      rmsDb: stats.rmsDb
    };
  } catch (_) {
    return null;
  } finally {
    if (ctx) {
      try { await ctx.close(); } catch (_) { /* ignore */ }
    }
  }
}

export async function inspectNative(file) {
  const kind = detectMediaKind(file);
  const url = URL.createObjectURL(file);
  const base = {
    name: file.name,
    ext: getExtension(file.name) || '无',
    mime: file.type || '未声明',
    kind,
    size: file.size,
    sizeText: formatBytes(file.size),
    lastModified: file.lastModified ? new Date(file.lastModified).toISOString() : '—'
  };
  try {
    if (kind === 'image') {
      base.media = await readImageMeta(url);
    } else if (kind === 'video') {
      base.media = await readVideoMeta(url);
      if (base.media?.duration) {
        base.media.estimatedBitrateKbps = Math.round((file.size * 8) / base.media.duration / 1000);
      }
    } else if (kind === 'audio') {
      base.media = await readAudioMeta(file);
      if (base.media?.duration) {
        base.media.estimatedBitrateKbps = Math.round((file.size * 8) / base.media.duration / 1000);
      }
    } else if (kind === 'subtitle') {
      const text = await file.text();
      base.media = {
        lines: text.split(/\r?\n/).length,
        chars: text.length
      };
    }
  } finally {
    URL.revokeObjectURL(url);
  }
  return base;
}

export function formatFfmpegRawSummary(rawLog) {
  const lines = String(rawLog || '').split(/\r?\n/);
  return lines.filter((l) => /^\s*(Input #|Duration:|Stream #|Metadata:|title|artist|album)/i.test(l)).join('\n');
}

export function summarizeFfprobe(json) {
  if (!json) return [];
  const rows = [];
  const fmt = json.format || {};
  if (fmt.format_long_name || fmt.format_name) {
    rows.push({ group: '容器', label: '封装格式', value: fmt.format_long_name || fmt.format_name });
  }
  if (fmt.duration) {
    rows.push({ group: '容器', label: '总时长', value: formatTime(Number(fmt.duration)) });
  }
  if (fmt.bit_rate) {
    rows.push({ group: '容器', label: '总码率', value: `${Math.round(Number(fmt.bit_rate) / 1000)} kbps` });
  }
  if (fmt.size) {
    rows.push({ group: '容器', label: '字节大小', value: `${formatBytes(Number(fmt.size))} (${Number(fmt.size).toLocaleString()} B)` });
  }
  if (fmt.tags && typeof fmt.tags === 'object') {
    for (const [k, v] of Object.entries(fmt.tags)) {
      rows.push({ group: '标签', label: k, value: String(v) });
    }
  }
  const streams = Array.isArray(json.streams) ? json.streams : [];
  streams.forEach((s, i) => {
    const tag = `流 #${i} (${s.codec_type || 'unknown'})`;
    const parts = [s.codec_name || '—'];
    if (s.profile) parts.push(s.profile);
    if (s.codec_type === 'video') {
      if (s.width && s.height) parts.push(`${s.width}×${s.height}`);
      if (s.pix_fmt) parts.push(s.pix_fmt);
      if (s.r_frame_rate && s.r_frame_rate !== '0/0') {
        const [n, d] = s.r_frame_rate.split('/').map(Number);
        if (n && d) parts.push(`${(n / d).toFixed(2).replace(/\.00$/, '')} fps`);
      }
      if (s.color_space) parts.push(s.color_space);
    } else if (s.codec_type === 'audio') {
      if (s.sample_rate) parts.push(`${s.sample_rate} Hz`);
      if (s.channels) parts.push(`${s.channels} 声道`);
      if (s.channel_layout) parts.push(s.channel_layout);
    } else if (s.codec_type === 'subtitle') {
      if (s.tags?.language) parts.push(s.tags.language);
    }
    if (s.bit_rate) parts.push(`${Math.round(Number(s.bit_rate) / 1000)} kbps`);
    rows.push({ group: '音视频流', label: tag, value: parts.join(' · ') });
  });
  return rows;
}
