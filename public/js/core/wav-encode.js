// Zero-dependency PCM WAV encoder & offline AudioBuffer slicing/effects.
// Allows instant audio trimming, fade, gain, reverse and WAV export without loading FFmpeg WASM.

export function encodePcmWav(channels, sampleRate, bitDepth = 16) {
  const numChannels = channels.length;
  const numSamples = channels[0]?.length || 0;
  const bytesPerSample = bitDepth === 24 ? 3 : 2;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numSamples * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (off, str) => {
    for (let i = 0; i < str.length; i += 1) view.setUint8(off + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);           // PCM chunk size
  view.setUint16(20, 1, true);            // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i += 1) {
    for (let ch = 0; ch < numChannels; ch += 1) {
      let s = channels[ch][i];
      if (!Number.isFinite(s)) s = 0;
      if (s > 1) s = 1;
      else if (s < -1) s = -1;
      if (bitDepth === 24) {
        const val = s < 0 ? Math.round(s * 0x800000) : Math.round(s * 0x7fffff);
        view.setUint8(offset, val & 0xff);
        view.setUint8(offset + 1, (val >> 8) & 0xff);
        view.setUint8(offset + 2, (val >> 16) & 0xff);
        offset += 3;
      } else {
        const val = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
        view.setInt16(offset, val, true);
        offset += 2;
      }
    }
  }
  return new Uint8Array(buffer);
}

export function processChannels(audioBuffer, options = {}) {
  const sr = audioBuffer.sampleRate;
  const total = audioBuffer.length;
  const startSec = Math.max(0, Number(options.startSec) || 0);
  const endSec = options.endSec != null && options.endSec > 0
    ? Math.min(audioBuffer.duration, Number(options.endSec))
    : audioBuffer.duration;
  const startIdx = Math.min(total, Math.floor(startSec * sr));
  const endIdx = Math.min(total, Math.max(startIdx, Math.ceil(endSec * sr)));
  const len = Math.max(0, endIdx - startIdx);

  const gainLinear = Math.pow(10, (Number(options.gainDb) || 0) / 20);
  const fadeInSamples = Math.min(len, Math.floor((Number(options.fadeInSec) || 0) * sr));
  const fadeOutSamples = Math.min(len, Math.floor((Number(options.fadeOutSec) || 0) * sr));
  const reverse = Boolean(options.reverse);
  const mono = Boolean(options.mono);

  const srcCount = audioBuffer.numberOfChannels;
  const outChannels = [];

  if (mono && srcCount > 1) {
    const out = new Float32Array(len);
    for (let i = 0; i < len; i += 1) {
      const srcIdx = reverse ? (endIdx - 1 - i) : (startIdx + i);
      let sum = 0;
      for (let ch = 0; ch < srcCount; ch += 1) sum += audioBuffer.getChannelData(ch)[srcIdx];
      out[i] = sum / srcCount;
    }
    outChannels.push(out);
  } else {
    for (let ch = 0; ch < srcCount; ch += 1) {
      const src = audioBuffer.getChannelData(ch);
      const out = new Float32Array(len);
      for (let i = 0; i < len; i += 1) {
        const srcIdx = reverse ? (endIdx - 1 - i) : (startIdx + i);
        out[i] = src[srcIdx];
      }
      outChannels.push(out);
    }
  }

  for (let ch = 0; ch < outChannels.length; ch += 1) {
    const data = outChannels[ch];
    for (let i = 0; i < len; i += 1) {
      let factor = gainLinear;
      if (fadeInSamples > 0 && i < fadeInSamples) factor *= i / fadeInSamples;
      if (fadeOutSamples > 0 && i >= len - fadeOutSamples) factor *= (len - 1 - i) / fadeOutSamples;
      data[i] *= factor;
    }
  }

  return { channels: outChannels, sampleRate: sr };
}

export function computeAudioStats(audioBuffer) {
  let peak = 0;
  let sumSq = 0;
  let count = 0;
  for (let ch = 0; ch < audioBuffer.numberOfChannels; ch += 1) {
    const data = audioBuffer.getChannelData(ch);
    const step = Math.max(1, Math.floor(data.length / 200000));
    for (let i = 0; i < data.length; i += step) {
      const v = Math.abs(data[i]);
      if (v > peak) peak = v;
      sumSq += data[i] * data[i];
      count += 1;
    }
  }
  const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
  const toDb = (lin) => (lin > 1e-6 ? 20 * Math.log10(lin) : -120);
  return {
    peak,
    peakDb: toDb(peak),
    rms,
    rmsDb: toDb(rms)
  };
}
