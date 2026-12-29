// Pure function builders for FFmpeg command-line argument arrays.
import { formatFfmpegTime } from './format.js';

export function buildAtempoChain(speed) {
  let s = Number(speed);
  if (!Number.isFinite(s) || s <= 0) return [];
  const filters = [];
  while (s > 2.0) {
    filters.push('atempo=2.0');
    s /= 2.0;
  }
  while (s < 0.5) {
    filters.push('atempo=0.5');
    s /= 0.5;
  }
  if (Math.abs(s - 1.0) > 0.001) {
    filters.push(`atempo=${s.toFixed(4).replace(/\.?0+$/, '')}`);
  }
  return filters;
}

export function buildVideoArgs(opts) {
  const {
    inputName = 'input.mp4',
    outputName = 'output.mp4',
    format = 'mp4',
    startSec = 0,
    endSec = 0,
    durationSec = 0,
    streamCopy = false,
    resolution = 'keep',
    customWidth = 0,
    customHeight = 0,
    fps = 'keep',
    crf = 23,
    videoBitrate = '',
    preset = 'veryfast',
    speed = 1,
    reverse = false,
    rotate = '0',
    flipH = false,
    flipV = false,
    crop = null, // { w, h, x, y }
    brightness = 0,
    contrast = 1,
    saturation = 1,
    grayscale = false,
    sharpen = false,
    mute = false,
    volumeDb = 0,
    fadeIn = 0,
    fadeOut = 0,
    audioBitrate = '128k',
    audioSampleRate = 'keep',
    extraAudioInput = null,
    replaceAudio = false,
    subtitleInput = null,
    subtitleMode = 'none', // 'none' | 'soft' | 'burn'
    fontPath = null
  } = opts;

  const isAudioOut = ['mp3', 'm4a', 'wav', 'flac', 'ogg'].includes(format);
  const isGifOut = format === 'gif';
  const isWebpAnim = format === 'webp-anim';

  const args = ['-y'];
  const hasTrim = startSec > 0.01 || (endSec > startSec + 0.01);
  const clipDur = endSec > startSec + 0.01 ? (endSec - startSec) : (durationSec > 0 ? Math.max(0, durationSec - startSec) : 0);

  if (streamCopy && !isAudioOut && !isGifOut && !isWebpAnim && !extraAudioInput && subtitleMode === 'none') {
    if (startSec > 0.01) args.push('-ss', formatFfmpegTime(startSec));
    args.push('-i', inputName);
    if (endSec > startSec + 0.01) args.push('-t', formatFfmpegTime(endSec - startSec));
    args.push('-c', 'copy', '-avoid_negative_ts', 'make_zero');
    if (format === 'mp4' || format === 'mov') args.push('-movflags', '+faststart');
    args.push(outputName);
    return args;
  }

  if (startSec > 0.01) args.push('-ss', formatFfmpegTime(startSec));
  args.push('-i', inputName);
  if (extraAudioInput) args.push('-i', extraAudioInput);
  if (subtitleInput && subtitleMode === 'soft') args.push('-i', subtitleInput);
  if (endSec > startSec + 0.01) args.push('-t', formatFfmpegTime(endSec - startSec));

  if (isAudioOut) {
    args.push('-vn');
    const af = buildAudioFilterChain({ volumeDb, fadeIn, fadeOut, speed, reverse, clipDur });
    if (af.length) args.push('-af', af.join(','));
    if (audioSampleRate && audioSampleRate !== 'keep') args.push('-ar', String(audioSampleRate));
    if (format === 'mp3') args.push('-c:a', 'libmp3lame', '-b:a', audioBitrate || '192k');
    else if (format === 'm4a') args.push('-c:a', 'aac', '-b:a', audioBitrate || '192k');
    else if (format === 'wav') args.push('-c:a', 'pcm_s16le');
    else if (format === 'flac') args.push('-c:a', 'flac');
    else if (format === 'ogg') args.push('-c:a', 'libvorbis', '-b:a', audioBitrate || '160k');
    args.push(outputName);
    return args;
  }

  // Video filter chain
  const vf = [];
  if (crop && crop.w > 0 && crop.h > 0) {
    vf.push(`crop=${Math.round(crop.w)}:${Math.round(crop.h)}:${Math.round(crop.x || 0)}:${Math.round(crop.y || 0)}`);
  }
  if (rotate === '90') vf.push('transpose=1');
  else if (rotate === '180') vf.push('transpose=2,transpose=2');
  else if (rotate === '270') vf.push('transpose=2');
  if (flipH) vf.push('hflip');
  if (flipV) vf.push('vflip');

  if (resolution && resolution !== 'keep') {
    if (resolution === 'custom' && customWidth > 0 && customHeight > 0) {
      vf.push(`scale=${Math.floor(customWidth / 2) * 2}:${Math.floor(customHeight / 2) * 2}`);
    } else if (/^\d+$/.test(String(resolution))) {
      const h = Number(resolution);
      vf.push(`scale=-2:${h}`);
    }
  } else if (isGifOut && customWidth > 0) {
    vf.push(`scale=${Math.round(customWidth)}:-1:flags=lanczos`);
  }

  const numB = Number(brightness) || 0;
  const numC = Number(contrast);
  const numS = Number(saturation);
  if (Math.abs(numB) > 0.001 || (Number.isFinite(numC) && Math.abs(numC - 1) > 0.001) || (Number.isFinite(numS) && Math.abs(numS - 1) > 0.001)) {
    vf.push(`eq=brightness=${numB.toFixed(2)}:contrast=${(Number.isFinite(numC) ? numC : 1).toFixed(2)}:saturation=${(Number.isFinite(numS) ? numS : 1).toFixed(2)}`);
  }
  if (grayscale) vf.push('hue=s=0');
  if (sharpen) vf.push('unsharp=5:5:0.8:3:3:0.4');
  if (Math.abs(Number(speed) - 1) > 0.001 && Number(speed) > 0) {
    vf.push(`setpts=${(1 / Number(speed)).toFixed(4)}*PTS`);
  }
  if (reverse) vf.push('reverse');
  if (fadeIn > 0) vf.push(`fade=t=in:st=0:d=${Number(fadeIn).toFixed(2)}`);
  if (fadeOut > 0 && clipDur > 0) {
    const outDur = clipDur / (Number(speed) > 0 ? Number(speed) : 1);
    const st = Math.max(0, outDur - Number(fadeOut));
    vf.push(`fade=t=out:st=${st.toFixed(2)}:d=${Number(fadeOut).toFixed(2)}`);
  }
  if (fps && fps !== 'keep') vf.push(`fps=${fps}`);
  if (subtitleInput && subtitleMode === 'burn') {
    const safeSub = subtitleInput.replace(/[:'\\]/g, '\\$&');
    if (fontPath) {
      const dir = fontPath.includes('/') ? fontPath.slice(0, fontPath.lastIndexOf('/')) : '.';
      vf.push(`subtitles=${safeSub}:fontsdir=${dir}`);
    } else {
      vf.push(`subtitles=${safeSub}`);
    }
  }

  if (isGifOut) {
    const gifFps = fps && fps !== 'keep' ? fps : 12;
    const widthExpr = customWidth > 0 ? Math.round(customWidth) : 480;
    const baseFilters = vf.filter((f) => !f.startsWith('scale=') && !f.startsWith('fps='));
    baseFilters.push(`fps=${gifFps}`, `scale=${widthExpr}:-1:flags=lanczos`, 'split[s0][s1]', '[s0]palettegen=stats_mode=diff[p]', '[s1][p]paletteuse=dither=bayer:bayer_scale=3');
    args.push('-vf', baseFilters.join(','), '-loop', '0', outputName);
    return args;
  }

  if (isWebpAnim) {
    if (vf.length) args.push('-vf', vf.join(','));
    args.push('-c:v', 'libwebp', '-loop', '0', '-quality', String(Math.max(20, Math.min(95, 100 - (crf || 23) * 2))), '-an', outputName);
    return args;
  }

  // Ensure even dimensions for yuv420p codecs
  if (format === 'mp4' || format === 'mov' || format === 'mkv' || format === 'flv' || format === 'ts') {
    vf.push('scale=trunc(iw/2)*2:trunc(ih/2)*2');
  }
  if (vf.length) args.push('-vf', vf.join(','));

  // Explicit mapping when mixing audio or soft subtitle
  if (extraAudioInput || (subtitleInput && subtitleMode === 'soft')) {
    args.push('-map', '0:v:0');
    if (!mute) {
      args.push('-map', extraAudioInput && replaceAudio ? '1:a:0' : '0:a:0?');
    }
    if (subtitleInput && subtitleMode === 'soft') {
      const subIdx = extraAudioInput ? 2 : 1;
      args.push('-map', `${subIdx}:0`);
    }
    if (extraAudioInput && !replaceAudio) {
      args.push('-shortest');
    }
  }

  if (format === 'webm') {
    args.push('-c:v', 'libvpx-vp9', '-crf', String(crf ?? 32), '-b:v', videoBitrate || '0', '-deadline', 'realtime', '-cpu-used', '4');
    if (mute) args.push('-an');
    else {
      const af = buildAudioFilterChain({ volumeDb, fadeIn, fadeOut, speed, reverse, clipDur });
      if (af.length) args.push('-af', af.join(','));
      args.push('-c:a', 'libopus', '-b:a', audioBitrate || '128k');
    }
    if (subtitleInput && subtitleMode === 'soft') args.push('-c:s', 'webvtt');
  } else if (format === 'avi') {
    args.push('-c:v', 'mpeg4', '-q:v', String(Math.max(2, Math.min(18, Math.round((crf ?? 23) / 2)))));
    if (mute) args.push('-an');
    else {
      const af = buildAudioFilterChain({ volumeDb, fadeIn, fadeOut, speed, reverse, clipDur });
      if (af.length) args.push('-af', af.join(','));
      args.push('-c:a', 'libmp3lame', '-b:a', audioBitrate || '128k');
    }
  } else {
    args.push('-c:v', 'libx264', '-preset', preset, '-pix_fmt', 'yuv420p');
    if (videoBitrate) args.push('-b:v', videoBitrate);
    else args.push('-crf', String(crf ?? 23));
    if (mute) args.push('-an');
    else {
      const af = buildAudioFilterChain({ volumeDb, fadeIn, fadeOut, speed, reverse, clipDur });
      if (af.length) args.push('-af', af.join(','));
      if (audioSampleRate && audioSampleRate !== 'keep') args.push('-ar', String(audioSampleRate));
      args.push('-c:a', 'aac', '-b:a', audioBitrate || '128k');
    }
    if (subtitleInput && subtitleMode === 'soft') {
      args.push('-c:s', format === 'mkv' ? 'srt' : 'mov_text');
    }
    if (format === 'mp4' || format === 'mov') args.push('-movflags', '+faststart');
  }

  if (hasTrim && extraAudioInput) {
    // Keep trim concise when replacing audio
    args.push('-shortest');
  }
  args.push(outputName);
  return args;
}

export function buildAudioFilterChain(opts = {}) {
  const {
    volumeDb = 0,
    normalize = false,
    fadeIn = 0,
    fadeOut = 0,
    speed = 1,
    reverse = false,
    highpassHz = 0,
    lowpassHz = 0,
    vocalCut = false,
    clipDur = 0
  } = opts;
  const af = [];
  if (vocalCut) af.push('pan=stereo|c0=c0-c1|c1=c1-c0');
  if (highpassHz > 0) af.push(`highpass=f=${Math.round(highpassHz)}`);
  if (lowpassHz > 0) af.push(`lowpass=f=${Math.round(lowpassHz)}`);
  if (Math.abs(Number(volumeDb) || 0) > 0.05) af.push(`volume=${Number(volumeDb).toFixed(1)}dB`);
  if (normalize) af.push('loudnorm=I=-16:TP=-1.5:LRA=11');
  if (Math.abs(Number(speed) - 1) > 0.001) af.push(...buildAtempoChain(speed));
  if (reverse) af.push('areverse');
  if (fadeIn > 0) af.push(`afade=t=in:st=0:d=${Number(fadeIn).toFixed(2)}`);
  if (fadeOut > 0 && clipDur > 0) {
    const outDur = clipDur / (Number(speed) > 0 ? Number(speed) : 1);
    const st = Math.max(0, outDur - Number(fadeOut));
    af.push(`afade=t=out:st=${st.toFixed(2)}:d=${Number(fadeOut).toFixed(2)}`);
  }
  return af;
}

export function buildAudioArgs(opts) {
  const {
    inputName = 'input.mp3',
    outputName = 'output.mp3',
    format = 'mp3',
    startSec = 0,
    endSec = 0,
    durationSec = 0,
    bitrate = '192k',
    sampleRate = 'keep',
    channels = 'keep',
    volumeDb = 0,
    normalize = false,
    fadeIn = 0,
    fadeOut = 0,
    speed = 1,
    reverse = false,
    highpassHz = 0,
    lowpassHz = 0,
    vocalCut = false,
    metadata = null
  } = opts;

  const args = ['-y'];
  const clipDur = endSec > startSec + 0.01 ? (endSec - startSec) : (durationSec > 0 ? Math.max(0, durationSec - startSec) : 0);
  if (startSec > 0.01) args.push('-ss', formatFfmpegTime(startSec));
  args.push('-i', inputName);
  if (endSec > startSec + 0.01) args.push('-t', formatFfmpegTime(endSec - startSec));

  const af = buildAudioFilterChain({ volumeDb, normalize, fadeIn, fadeOut, speed, reverse, highpassHz, lowpassHz, vocalCut, clipDur });
  if (af.length) args.push('-af', af.join(','));
  if (sampleRate && sampleRate !== 'keep') args.push('-ar', String(sampleRate));
  if (channels === '1' || channels === '2') args.push('-ac', String(channels));

  if (metadata && typeof metadata === 'object') {
    for (const [key, val] of Object.entries(metadata)) {
      if (val && String(val).trim()) args.push('-metadata', `${key}=${String(val).trim()}`);
    }
  }

  if (format === 'mp3') args.push('-c:a', 'libmp3lame', '-b:a', bitrate || '192k', '-id3v2_version', '3');
  else if (format === 'wav') args.push('-c:a', 'pcm_s16le');
  else if (format === 'wav24') args.push('-c:a', 'pcm_s24le');
  else if (format === 'flac') args.push('-c:a', 'flac');
  else if (format === 'm4a') args.push('-c:a', 'aac', '-b:a', bitrate || '192k');
  else if (format === 'ogg') args.push('-c:a', 'libvorbis', '-b:a', bitrate || '160k');
  else if (format === 'opus') args.push('-c:a', 'libopus', '-b:a', bitrate || '128k');
  else if (format === 'aiff') args.push('-c:a', 'pcm_s16be');

  args.push(outputName);
  return args;
}

export function buildMixAudioArgs({ inputA, inputB, volA = 1, volB = 0.5, outputName = 'mixed.mp3', format = 'mp3', bitrate = '192k' }) {
  const args = [
    '-y', '-i', inputA, '-i', inputB,
    '-filter_complex', `[0:a]volume=${Number(volA).toFixed(2)}[a0];[1:a]volume=${Number(volB).toFixed(2)}[a1];[a0][a1]amix=inputs=2:duration=longest:dropout_transition=2[out]`,
    '-map', '[out]'
  ];
  if (format === 'wav') args.push('-c:a', 'pcm_s16le');
  else if (format === 'flac') args.push('-c:a', 'flac');
  else if (format === 'm4a') args.push('-c:a', 'aac', '-b:a', bitrate);
  else args.push('-c:a', 'libmp3lame', '-b:a', bitrate);
  args.push(outputName);
  return args;
}

export function buildConcatAudioArgs({ inputs, outputName = 'merged.mp3', format = 'mp3', bitrate = '192k' }) {
  const args = ['-y'];
  inputs.forEach((name) => args.push('-i', name));
  const chain = inputs.map((_, i) => `[${i}:a]`).join('') + `concat=n=${inputs.length}:v=0:a=1[out]`;
  args.push('-filter_complex', chain, '-map', '[out]');
  if (format === 'wav') args.push('-c:a', 'pcm_s16le');
  else if (format === 'flac') args.push('-c:a', 'flac');
  else if (format === 'm4a') args.push('-c:a', 'aac', '-b:a', bitrate);
  else args.push('-c:a', 'libmp3lame', '-b:a', bitrate);
  args.push(outputName);
  return args;
}

export function buildConcatVideoArgs({ inputs, outputName = 'merged.mp4', width = 1280, height = 720, fps = 30, sameSpecCopy = false, listFile = 'concat.txt' }) {
  if (sameSpecCopy) {
    return ['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-movflags', '+faststart', outputName];
  }
  const args = ['-y'];
  inputs.forEach((name) => args.push('-i', name));
  const prep = inputs.map((_, i) =>
    `[${i}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps}[v${i}];[${i}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`
  );
  const concatIn = inputs.map((_, i) => `[v${i}][a${i}]`).join('');
  prep.push(`${concatIn}concat=n=${inputs.length}:v=1:a=1[vout][aout]`);
  args.push(
    '-filter_complex', prep.join(';'),
    '-map', '[vout]', '-map', '[aout]',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart',
    outputName
  );
  return args;
}

export function buildSlideshowArgs({ framePattern = 'slide_%04d.png', secondsPerSlide = 2, fps = 30, width = 1280, height = 720, audioInput = null, outputName = 'slideshow.mp4' }) {
  const inputRate = (1 / Math.max(0.2, Number(secondsPerSlide) || 2)).toFixed(4);
  const args = ['-y', '-framerate', inputRate, '-i', framePattern];
  if (audioInput) args.push('-i', audioInput);
  args.push(
    '-vf', `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,format=yuv420p`,
    '-r', String(fps),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p'
  );
  if (audioInput) args.push('-c:a', 'aac', '-b:a', '128k', '-shortest');
  args.push('-movflags', '+faststart', outputName);
  return args;
}

export function tokenizeCommand(input) {
  const tokens = [];
  let current = '';
  let quote = null;
  let escaping = false;
  for (let i = 0; i < String(input || '').length; i += 1) {
    const ch = input[i];
    if (escaping) {
      current += ch;
      escaping = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escaping = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (current) tokens.push(current);
  return tokens;
}

export function formatCommandPreview(args) {
  return 'ffmpeg ' + args.map((a) => (/[\s"'|;]/.test(a) ? `"${String(a).replace(/"/g, '\\"')}"` : a)).join(' ');
}
