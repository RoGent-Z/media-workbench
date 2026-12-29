import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOutputFilename,
  detectMediaKind,
  formatBytes,
  formatDelta,
  formatFfmpegTime,
  formatTime,
  parseTime,
  uniqueFilename
} from '../public/js/core/format.js';
import { crc32, createZipBytes } from '../public/js/core/zip.js';
import {
  parseSubtitles,
  replaceSubtitleText,
  scaleSubtitles,
  serializeSubtitles,
  shiftSubtitles
} from '../public/js/core/subtitle-io.js';
import { buildIcoBytes } from '../public/js/core/ico.js';
import { encodePcmWav } from '../public/js/core/wav-encode.js';
import { encodeAnimatedGif } from '../public/js/core/gif-encode.js';
import {
  buildAtempoChain,
  buildAudioArgs,
  buildConcatVideoArgs,
  buildMixAudioArgs,
  buildSlideshowArgs,
  buildVideoArgs,
  tokenizeCommand
} from '../public/js/core/ffmpeg-args.js';

test('format utilities handle edge cases and conversions', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1024), '1.00 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.00 MB');
  assert.equal(formatBytes(-1), '—');

  assert.equal(formatTime(0), '00:00.000');
  assert.equal(formatTime(65.432), '01:05.432');
  assert.equal(formatTime(3661.5, false), '01:01:01');
  assert.equal(formatFfmpegTime(65.4), '00:01:05.400');

  assert.equal(parseTime('01:02:03.500'), 3723.5);
  assert.equal(parseTime('02:30'), 150);
  assert.equal(parseTime('12.5'), 12.5);
  assert.ok(Number.isNaN(parseTime('bad')));

  assert.equal(formatDelta(1000, 500), '-50.0%');
  assert.equal(formatDelta(1000, 1250), '+25.0%');

  assert.equal(buildOutputFilename('demo:clip?.mov', 'mp4', 'edit'), 'demo_clip__edit.mp4');
  const used = new Set();
  assert.equal(uniqueFilename('a.png', used), 'a.png');
  assert.equal(uniqueFilename('a.png', used), 'a_2.png');
  assert.equal(uniqueFilename('a.png', used), 'a_3.png');

  assert.equal(detectMediaKind({ name: 'foo.mkv', type: '' }), 'video');
  assert.equal(detectMediaKind({ name: 'bar.flac', type: '' }), 'audio');
  assert.equal(detectMediaKind({ name: 'pic.webp', type: 'image/webp' }), 'image');
  assert.equal(detectMediaKind({ name: 'cap.srt', type: '' }), 'subtitle');
});

test('crc32 and ZIP archive builder produce valid stored ZIP structure', () => {
  const hello = new TextEncoder().encode('123456789');
  assert.equal(crc32(hello), 0xcbf43926);

  const zip = createZipBytes([
    { name: 'a.txt', data: new TextEncoder().encode('hello') },
    { name: 'dir/中文.txt', data: new TextEncoder().encode('world') }
  ]);
  const dv = new DataView(zip.buffer);
  assert.equal(dv.getUint32(0, true), 0x04034b50, 'Local file header signature');
  assert.equal(dv.getUint32(zip.byteLength - 22, true), 0x06054b50, 'EOCD signature');
  assert.equal(dv.getUint16(zip.byteLength - 12, true), 2, 'Total entries count');
});

test('subtitle parser, converter, shifter, scaler and replacer round-trip accurately', () => {
  const srt = `1
00:00:01,000 --> 00:00:03,500
你好，世界

2
00:00:04,000 --> 00:00:06,200
Hello World
`;
  const parsed = parseSubtitles(srt, 'demo.srt');
  assert.equal(parsed.format, 'srt');
  assert.equal(parsed.cues.length, 2);
  assert.equal(parsed.cues[0].startMs, 1000);

  const vtt = serializeSubtitles(parsed.cues, 'vtt');
  assert.match(vtt, /^WEBVTT/);
  assert.match(vtt, /00:00:01\.000 --> 00:00:03\.500/);

  const ass = serializeSubtitles(parsed.cues, 'ass');
  assert.match(ass, /\[Events\]/);
  assert.match(ass, /Dialogue: 0,0:00:01\.00,0:00:03\.50/);
  const reParsedAss = parseSubtitles(ass, 'demo.ass');
  assert.equal(reParsedAss.cues.length, 2);

  const lrc = serializeSubtitles(parsed.cues, 'lrc');
  assert.match(lrc, /\[00:01\.00\]你好，世界/);
  const reParsedLrc = parseSubtitles(lrc, 'demo.lrc');
  assert.equal(reParsedLrc.cues.length, 2);

  const shifted = shiftSubtitles(parsed.cues, -500);
  assert.equal(shifted[0].startMs, 500);
  assert.equal(shifted[0].endMs, 3000);

  const scaled = scaleSubtitles(parsed.cues, 2);
  assert.equal(scaled[0].startMs, 2000);
  assert.equal(scaled[0].endMs, 7000);

  const replaced = replaceSubtitleText(parsed.cues, 'hello', 'Hi', { caseSensitive: false });
  assert.equal(replaced.count, 1);
  assert.equal(replaced.cues[1].text, 'Hi World');
});

test('ICO, PCM WAV and GIF89a binary encoders emit valid container headers', () => {
  const ico = buildIcoBytes([
    { width: 16, height: 16, pngBytes: new Uint8Array([1, 2, 3, 4]) },
    { width: 256, height: 256, pngBytes: new Uint8Array([5, 6, 7]) }
  ]);
  const iv = new DataView(ico.buffer);
  assert.equal(iv.getUint16(2, true), 1);
  assert.equal(iv.getUint16(4, true), 2);
  assert.equal(ico[6 + 16], 0, '256px encodes as 0 in ICO directory');

  const ch0 = new Float32Array([0, 0.5, -0.5, 1.0, -1.0]);
  const wav16 = encodePcmWav([ch0, ch0], 48000, 16);
  const wv = new DataView(wav16.buffer);
  assert.equal(new TextDecoder().decode(wav16.slice(0, 4)), 'RIFF');
  assert.equal(new TextDecoder().decode(wav16.slice(8, 12)), 'WAVE');
  assert.equal(wv.getUint16(22, true), 2);
  assert.equal(wv.getUint32(24, true), 48000);
  assert.equal(wv.getUint16(34, true), 16);
  assert.equal(wav16.byteLength, 44 + 5 * 2 * 2);

  const wav24 = encodePcmWav([ch0], 44100, 24);
  assert.equal(wav24.byteLength, 44 + 5 * 3);

  const frameA = new Uint8Array(4 * 4 * 4);
  const frameB = new Uint8Array(4 * 4 * 4);
  for (let i = 0; i < 16; i += 1) {
    frameA[i * 4] = 200; frameA[i * 4 + 3] = 255;
    frameB[i * 4 + 2] = 220; frameB[i * 4 + 3] = 255;
  }
  const gif = encodeAnimatedGif(4, 4, [{ rgba: frameA, delayMs: 200 }, { rgba: frameB, delayMs: 200 }], 0);
  assert.equal(new TextDecoder().decode(gif.slice(0, 6)), 'GIF89a');
  assert.equal(gif[gif.byteLength - 1], 0x3b, 'GIF trailer byte');
});

test('FFmpeg argument builders cover stream copy, GIF palette, atempo chain, mix, concat, slideshow and tokenizer', () => {
  assert.deepEqual(buildAtempoChain(4), ['atempo=2.0', 'atempo=2']);
  assert.deepEqual(buildAtempoChain(0.25), ['atempo=0.5', 'atempo=0.5']);
  assert.deepEqual(buildAtempoChain(1), []);

  const copyArgs = buildVideoArgs({
    inputName: 'in.mp4', outputName: 'out.mp4', format: 'mp4',
    startSec: 10, endSec: 25, streamCopy: true
  });
  assert.ok(copyArgs.includes('-c') && copyArgs.includes('copy'));
  assert.ok(copyArgs.includes('-ss') && copyArgs.includes('-t'));

  const gifArgs = buildVideoArgs({
    inputName: 'in.mp4', outputName: 'out.gif', format: 'gif',
    customWidth: 480, fps: 12
  });
  assert.ok(gifArgs.join(' ').includes('palettegen'));
  assert.ok(gifArgs.join(' ').includes('paletteuse'));

  const extractArgs = buildVideoArgs({
    inputName: 'in.mp4', outputName: 'out.mp3', format: 'mp3', audioBitrate: '192k'
  });
  assert.ok(extractArgs.includes('-vn') && extractArgs.includes('libmp3lame'));

  const audArgs = buildAudioArgs({
    inputName: 'a.wav', outputName: 'a.flac', format: 'flac',
    normalize: true, vocalCut: true, metadata: { title: 'Demo', artist: 'Tester' }
  });
  assert.ok(audArgs.includes('flac'));
  assert.ok(audArgs.join(' ').includes('loudnorm'));
  assert.ok(audArgs.includes('-metadata'));

  const mixArgs = buildMixAudioArgs({ inputA: 'a.mp3', inputB: 'b.mp3', outputName: 'm.mp3' });
  assert.ok(mixArgs.join(' ').includes('amix=inputs=2'));

  const concatArgs = buildConcatVideoArgs({ inputs: ['a.mp4', 'b.mp4'], outputName: 'out.mp4' });
  assert.ok(concatArgs.join(' ').includes('concat=n=2:v=1:a=1'));

  const slideArgs = buildSlideshowArgs({ secondsPerSlide: 2, audioInput: 'bgm.mp3' });
  assert.ok(slideArgs.includes('-shortest'));

  assert.deepEqual(
    tokenizeCommand('-i "my video.mp4" -vf scale=720:-2 output.mp4'),
    ['-i', 'my video.mp4', '-vf', 'scale=720:-2', 'output.mp4']
  );
});
