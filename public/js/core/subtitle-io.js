// Pure JS subtitle parser / converter / timeline editor.
// Supports SRT, WebVTT, ASS/SSA, LRC and plain text cues.

function stripBom(text) {
  return String(text || '').replace(/^\uFEFF/, '');
}

function normalizeNewlines(text) {
  return stripBom(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

export function parseTimestampToMs(raw) {
  const s = String(raw || '').trim().replace(',', '.');
  const m = s.match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?$/);
  if (!m) return NaN;
  const h = Number(m[1] || 0);
  const min = Number(m[2]);
  const sec = Number(m[3]);
  const frac = m[4] ? Number(m[4].padEnd(3, '0')) : 0;
  return (((h * 60 + min) * 60) + sec) * 1000 + frac;
}

export function formatMsSrt(ms) {
  const clamped = Math.max(0, Math.round(ms));
  const rem = clamped % 1000;
  const totalSec = Math.floor(clamped / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(rem).padStart(3, '0')}`;
}

export function formatMsVtt(ms) {
  return formatMsSrt(ms).replace(',', '.');
}

export function formatMsAss(ms) {
  const clamped = Math.max(0, Math.round(ms));
  const cs = Math.floor((clamped % 1000) / 10);
  const totalSec = Math.floor(clamped / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function formatMsLrc(ms) {
  const clamped = Math.max(0, Math.round(ms));
  const cs = Math.floor((clamped % 1000) / 10);
  const totalSec = Math.floor(clamped / 1000);
  const s = totalSec % 60;
  const m = Math.floor(totalSec / 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function detectSubtitleFormat(text, filename = '') {
  const ext = String(filename).split('.').pop()?.toLowerCase() || '';
  const body = normalizeNewlines(text).trimStart();
  if (body.startsWith('WEBVTT') || ext === 'vtt') return 'vtt';
  if (/^\[Script Info\]/im.test(body) || /^Dialogue:/im.test(body) || ext === 'ass' || ext === 'ssa') return 'ass';
  if (/^\[\d{2}:\d{2}\.\d{2,3}\]/m.test(body) || ext === 'lrc') return 'lrc';
  if (/-->/.test(body) || ext === 'srt') return 'srt';
  return 'txt';
}

function parseSrtOrVtt(text) {
  const body = normalizeNewlines(text).replace(/^WEBVTT[^\n]*\n?/i, '');
  const blocks = body.split(/\n{2,}/);
  const cues = [];
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trimEnd());
    const arrowIdx = lines.findIndex((l) => l.includes('-->'));
    if (arrowIdx === -1) continue;
    const timing = lines[arrowIdx];
    const m = timing.match(/([\d:,.]+)\s*-->\s*([\d:,.]+)/);
    if (!m) continue;
    const startMs = parseTimestampToMs(m[1]);
    const endMs = parseTimestampToMs(m[2]);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;
    const cueText = lines.slice(arrowIdx + 1).join('\n').trim();
    cues.push({
      id: cues.length + 1,
      startMs,
      endMs: Math.max(startMs, endMs),
      text: cueText
    });
  }
  return cues;
}

function parseAss(text) {
  const lines = normalizeNewlines(text).split('\n');
  const cues = [];
  for (const line of lines) {
    if (!/^Dialogue:/i.test(line)) continue;
    const rest = line.replace(/^Dialogue:\s*/i, '');
    const parts = [];
    let start = 0;
    for (let i = 0; i < 9; i += 1) {
      const comma = rest.indexOf(',', start);
      if (comma === -1) break;
      parts.push(rest.slice(start, comma).trim());
      start = comma + 1;
    }
    if (parts.length < 9) continue;
    const rawText = rest.slice(start);
    const startMs = parseTimestampToMs(parts[1]);
    const endMs = parseTimestampToMs(parts[2]);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;
    const cleaned = rawText
      .replace(/\{[^}]*\}/g, '')
      .replace(/\\N/g, '\n')
      .replace(/\\n/g, '\n')
      .replace(/\\h/g, ' ')
      .trim();
    cues.push({
      id: cues.length + 1,
      startMs,
      endMs: Math.max(startMs, endMs),
      text: cleaned
    });
  }
  return cues;
}

function parseLrc(text) {
  const lines = normalizeNewlines(text).split('\n');
  const items = [];
  for (const line of lines) {
    const matchAll = [...line.matchAll(/\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g)];
    if (!matchAll.length) continue;
    const lyric = line.replace(/\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/g, '').trim();
    for (const m of matchAll) {
      const ms = Number(m[1]) * 60000 + Number(m[2]) * 1000 + (m[3] ? Number(m[3].padEnd(3, '0')) : 0);
      items.push({ startMs: ms, text: lyric });
    }
  }
  items.sort((a, b) => a.startMs - b.startMs);
  return items.map((item, idx) => ({
    id: idx + 1,
    startMs: item.startMs,
    endMs: idx + 1 < items.length ? Math.max(item.startMs, items[idx + 1].startMs) : item.startMs + 3000,
    text: item.text
  }));
}

export function parseSubtitles(text, filename = '') {
  const format = detectSubtitleFormat(text, filename);
  if (format === 'ass') return { format, cues: parseAss(text) };
  if (format === 'lrc') return { format, cues: parseLrc(text) };
  if (format === 'srt' || format === 'vtt') return { format, cues: parseSrtOrVtt(text) };
  const lines = normalizeNewlines(text).split('\n').map((l) => l.trim()).filter(Boolean);
  return {
    format: 'txt',
    cues: lines.map((line, i) => ({
      id: i + 1,
      startMs: i * 3000,
      endMs: (i + 1) * 3000,
      text: line
    }))
  };
}

export function serializeSubtitles(cues, targetFormat = 'srt') {
  const ordered = [...cues]
    .map((c, idx) => ({
      id: idx + 1,
      startMs: Math.max(0, Math.round(Number(c.startMs) || 0)),
      endMs: Math.max(0, Math.round(Number(c.endMs) || 0)),
      text: String(c.text ?? '')
    }))
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);

  const fmt = String(targetFormat || 'srt').toLowerCase();
  if (fmt === 'vtt') {
    const body = ordered.map((c, i) => `${i + 1}\n${formatMsVtt(c.startMs)} --> ${formatMsVtt(Math.max(c.startMs, c.endMs))}\n${c.text}`).join('\n\n');
    return `WEBVTT\n\n${body}\n`;
  }
  if (fmt === 'ass') {
    const header = [
      '[Script Info]',
      'ScriptType: v4.00+',
      'PlayResX: 1920',
      'PlayResY: 1080',
      'WrapStyle: 0',
      'ScaledBorderAndShadow: yes',
      '',
      '[V4+ Styles]',
      'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
      'Style: Default,Noto Sans CJK SC,54,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,2,0,2,40,40,42,1',
      '',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'
    ].join('\n');
    const rows = ordered.map((c) => {
      const escaped = c.text.replace(/\r?\n/g, '\\N');
      return `Dialogue: 0,${formatMsAss(c.startMs)},${formatMsAss(Math.max(c.startMs, c.endMs))},Default,,0,0,0,,${escaped}`;
    });
    return `${header}\n${rows.join('\n')}\n`;
  }
  if (fmt === 'lrc') {
    return ordered.map((c) => `[${formatMsLrc(c.startMs)}]${c.text.replace(/\r?\n/g, ' ')}`).join('\n') + '\n';
  }
  if (fmt === 'txt') {
    return ordered.map((c) => c.text).join('\n') + '\n';
  }
  // default: srt
  return ordered.map((c, i) => `${i + 1}\n${formatMsSrt(c.startMs)} --> ${formatMsSrt(Math.max(c.startMs, c.endMs))}\n${c.text}`).join('\n\n') + '\n';
}

export function shiftSubtitles(cues, offsetMs) {
  const delta = Number(offsetMs) || 0;
  return cues.map((c, i) => {
    const startMs = Math.max(0, Math.round(c.startMs + delta));
    const endMs = Math.max(startMs, Math.round(c.endMs + delta));
    return { ...c, id: i + 1, startMs, endMs };
  });
}

export function scaleSubtitles(cues, factor) {
  const f = Number(factor);
  if (!Number.isFinite(f) || f <= 0) return cues;
  return cues.map((c, i) => {
    const startMs = Math.max(0, Math.round(c.startMs * f));
    const endMs = Math.max(startMs, Math.round(c.endMs * f));
    return { ...c, id: i + 1, startMs, endMs };
  });
}

export function replaceSubtitleText(cues, find, replacement, options = {}) {
  const query = String(find || '');
  if (!query) return { cues, count: 0 };
  const flags = options.caseSensitive ? 'g' : 'gi';
  const pattern = options.useRegex
    ? new RegExp(query, flags)
    : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
  let count = 0;
  const next = cues.map((c) => {
    const updated = String(c.text || '').replace(pattern, () => {
      count += 1;
      return replacement;
    });
    return updated === c.text ? c : { ...c, text: updated };
  });
  return { cues: next, count };
}
