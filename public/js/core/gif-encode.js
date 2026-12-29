// Zero-dependency GIF89a animated GIF encoder (median-cut 256-color quantizer + LZW).
// Enables instant image-sequence-to-GIF export directly in the browser with no FFmpeg load.

function quantizeFrame(rgba, pixelCount) {
  // Sample up to 16,384 pixels for fast median cut palette building.
  const stride = Math.max(1, Math.floor(pixelCount / 16384));
  const samples = [];
  for (let i = 0; i < pixelCount; i += stride) {
    const o = i * 4;
    if (rgba[o + 3] < 64) continue;
    samples.push([rgba[o], rgba[o + 1], rgba[o + 2]]);
  }
  if (!samples.length) {
    const palette = new Uint8Array(256 * 3);
    const indexed = new Uint8Array(pixelCount);
    return { palette, indexed };
  }

  let boxes = [samples];
  while (boxes.length < 255) {
    let splitIdx = -1;
    let bestRange = -1;
    let bestChannel = 0;
    for (let b = 0; b < boxes.length; b += 1) {
      const box = boxes[b];
      if (box.length < 2) continue;
      let minR = 255, maxR = 0, minG = 255, maxG = 0, minB = 255, maxB = 0;
      for (let i = 0; i < box.length; i += 1) {
        const p = box[i];
        if (p[0] < minR) minR = p[0]; if (p[0] > maxR) maxR = p[0];
        if (p[1] < minG) minG = p[1]; if (p[1] > maxG) maxG = p[1];
        if (p[2] < minB) minB = p[2]; if (p[2] > maxB) maxB = p[2];
      }
      const rR = maxR - minR, rG = maxG - minG, rB = maxB - minB;
      const range = Math.max(rR, rG, rB);
      if (range > bestRange) {
        bestRange = range;
        splitIdx = b;
        bestChannel = rG >= rR && rG >= rB ? 1 : rR >= rB ? 0 : 2;
      }
    }
    if (splitIdx === -1 || bestRange <= 2) break;
    const box = boxes.splice(splitIdx, 1)[0];
    box.sort((a, b) => a[bestChannel] - b[bestChannel]);
    const mid = box.length >> 1;
    boxes.push(box.slice(0, mid), box.slice(mid));
  }

  const palette = new Uint8Array(256 * 3);
  const colors = [];
  for (let i = 0; i < boxes.length && i < 256; i += 1) {
    const box = boxes[i];
    let sr = 0, sg = 0, sb = 0;
    for (let j = 0; j < box.length; j += 1) {
      sr += box[j][0]; sg += box[j][1]; sb += box[j][2];
    }
    const r = Math.round(sr / box.length);
    const g = Math.round(sg / box.length);
    const b = Math.round(sb / box.length);
    palette[i * 3] = r;
    palette[i * 3 + 1] = g;
    palette[i * 3 + 2] = b;
    colors.push([r, g, b]);
  }

  // Build 5-5-5 lookup cache for fast nearest color mapping.
  const lut = new Int16Array(32768).fill(-1);
  const indexed = new Uint8Array(pixelCount);
  const cLen = colors.length;
  for (let i = 0; i < pixelCount; i += 1) {
    const o = i * 4;
    const r = rgba[o], g = rgba[o + 1], b = rgba[o + 2];
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let idx = lut[key];
    if (idx === -1) {
      let bestDist = Infinity;
      idx = 0;
      for (let c = 0; c < cLen; c += 1) {
        const col = colors[c];
        const dr = r - col[0], dg = g - col[1], db = b - col[2];
        const dist = dr * dr + dg * dg + db * db;
        if (dist < bestDist) {
          bestDist = dist;
          idx = c;
          if (dist === 0) break;
        }
      }
      lut[key] = idx;
    }
    indexed[i] = idx;
  }

  return { palette, indexed };
}

function lzwEncode(indexed, minCodeSize = 8) {
  const clearCode = 1 << minCodeSize;
  const endCode = clearCode + 1;
  const out = [];
  let curByte = 0;
  let curBits = 0;

  const pushBits = (code, size) => {
    curByte |= code << curBits;
    curBits += size;
    while (curBits >= 8) {
      out.push(curByte & 0xff);
      curByte >>>= 8;
      curBits -= 8;
    }
  };

  let codeSize = minCodeSize + 1;
  let nextCode = endCode + 1;
  let dict = new Map();

  const reset = () => {
    dict = new Map();
    codeSize = minCodeSize + 1;
    nextCode = endCode + 1;
  };

  pushBits(clearCode, codeSize);
  let prefix = indexed[0];

  for (let i = 1; i < indexed.length; i += 1) {
    const k = indexed[i];
    const key = (prefix << 8) | k;
    const found = dict.get(key);
    if (found !== undefined) {
      prefix = found;
    } else {
      pushBits(prefix, codeSize);
      if (nextCode < 4096) {
        dict.set(key, nextCode);
        nextCode += 1;
        if (nextCode > (1 << codeSize) && codeSize < 12) codeSize += 1;
      } else {
        pushBits(clearCode, codeSize);
        reset();
      }
      prefix = k;
    }
  }
  pushBits(prefix, codeSize);
  pushBits(endCode, codeSize);
  if (curBits > 0) out.push(curByte & 0xff);

  // Split into GIF sub-blocks (max 255 bytes each)
  const blocks = [minCodeSize];
  let pos = 0;
  while (pos < out.length) {
    const len = Math.min(255, out.length - pos);
    blocks.push(len);
    for (let i = 0; i < len; i += 1) blocks.push(out[pos + i]);
    pos += len;
  }
  blocks.push(0); // block terminator
  return new Uint8Array(blocks);
}

export function encodeAnimatedGif(width, height, frames, loop = 0) {
  // frames: Array<{ rgba: Uint8ClampedArray | Uint8Array, delayMs: number }>
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const pixelCount = w * h;
  const chunks = [];

  const pushBytes = (arr) => chunks.push(arr instanceof Uint8Array ? arr : new Uint8Array(arr));

  // Header GIF89a + Logical Screen Descriptor (no global color table; each frame carries its own)
  pushBytes([
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61,
    w & 0xff, (w >> 8) & 0xff,
    h & 0xff, (h >> 8) & 0xff,
    0x70, 0x00, 0x00
  ]);

  // NETSCAPE2.0 looping extension
  if (frames.length > 1) {
    pushBytes([
      0x21, 0xff, 0x0b,
      0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30,
      0x03, 0x01,
      loop & 0xff, (loop >> 8) & 0xff,
      0x00
    ]);
  }

  for (const frame of frames) {
    const delayCs = Math.max(2, Math.round((frame.delayMs || 100) / 10));
    const { palette, indexed } = quantizeFrame(frame.rgba, pixelCount);
    // Graphic Control Extension
    pushBytes([
      0x21, 0xf9, 0x04, 0x04,
      delayCs & 0xff, (delayCs >> 8) & 0xff,
      0x00, 0x00
    ]);
    // Image Descriptor with local 256-color table (flag 0x87)
    pushBytes([
      0x2c, 0x00, 0x00, 0x00, 0x00,
      w & 0xff, (w >> 8) & 0xff,
      h & 0xff, (h >> 8) & 0xff,
      0x87
    ]);
    pushBytes(palette);
    pushBytes(lzwEncode(indexed, 8));
  }

  pushBytes([0x3b]); // Trailer

  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const result = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    result.set(c, off);
    off += c.byteLength;
  }
  return result;
}
