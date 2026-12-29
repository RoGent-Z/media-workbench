// Shared UI helpers: toast, downloads, drop zones, canvas image decoding/encoding.

let toastTimer = null;

export function showToast(message, type = 'info', duration = 3000) {
  let host = document.getElementById('toastHost');
  if (!host) {
    host = document.createElement('div');
    host.id = 'toastHost';
    host.className = 'toast-host';
    document.body.appendChild(host);
  }
  const el = document.createElement('div');
  el.className = `toast is-${type}`;
  el.setAttribute('role', 'status');
  el.textContent = message;
  host.innerHTML = '';
  host.appendChild(el);
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (el.parentNode) el.parentNode.removeChild(el);
  }, duration);
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function downloadBytes(bytes, filename, mime = 'application/octet-stream') {
  downloadBlob(new Blob([bytes], { type: mime }), filename);
}

export async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return true;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(ta);
  return ok;
}

export function bindDropzone(el, onFiles) {
  if (!el) return () => {};
  const prevent = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
  };
  const onEnter = (ev) => { prevent(ev); el.classList.add('is-dragover'); };
  const onLeave = (ev) => {
    prevent(ev);
    if (!el.contains(ev.relatedTarget)) el.classList.remove('is-dragover');
  };
  const onDrop = (ev) => {
    prevent(ev);
    el.classList.remove('is-dragover');
    const files = [...(ev.dataTransfer?.files || [])];
    if (files.length) onFiles(files);
  };
  el.addEventListener('dragenter', onEnter);
  el.addEventListener('dragover', onEnter);
  el.addEventListener('dragleave', onLeave);
  el.addEventListener('drop', onDrop);
  return () => {
    el.removeEventListener('dragenter', onEnter);
    el.removeEventListener('dragover', onEnter);
    el.removeEventListener('dragleave', onLeave);
    el.removeEventListener('drop', onDrop);
  };
}

export function loadImageElement(fileOrBlob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(fileOrBlob);
    const img = new Image();
    img.onload = () => resolve({ img, url, width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('无法解码该图片格式'));
    };
    img.src = url;
  });
}

export function canvasToBlob(canvas, mime, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) reject(new Error(`浏览器不支持编码 ${mime}`));
        else resolve(blob);
      },
      mime,
      quality
    );
  });
}

export function canvasToBmpBytes(canvas) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const rowSize = Math.floor((24 * w + 31) / 32) * 4;
  const pixelBytes = rowSize * h;
  const buf = new ArrayBuffer(54 + pixelBytes);
  const view = new DataView(buf);
  const out = new Uint8Array(buf);

  // BITMAPFILEHEADER
  out[0] = 0x42; out[1] = 0x4d;
  view.setUint32(2, 54 + pixelBytes, true);
  view.setUint32(10, 54, true);
  // BITMAPINFOHEADER
  view.setUint32(14, 40, true);
  view.setInt32(18, w, true);
  view.setInt32(22, h, true); // bottom-up
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  view.setUint32(34, pixelBytes, true);

  for (let y = 0; y < h; y += 1) {
    const srcY = h - 1 - y;
    const dstRow = 54 + y * rowSize;
    for (let x = 0; x < w; x += 1) {
      const s = (srcY * w + x) * 4;
      const d = dstRow + x * 3;
      const a = rgba[s + 3] / 255;
      // Flatten alpha against white background
      out[d] = Math.round(rgba[s + 2] * a + 255 * (1 - a));
      out[d + 1] = Math.round(rgba[s + 1] * a + 255 * (1 - a));
      out[d + 2] = Math.round(rgba[s] * a + 255 * (1 - a));
    }
  }
  return out;
}

let cachedAvifSupport = null;
export function detectAvifEncodeSupport() {
  if (cachedAvifSupport !== null) return cachedAvifSupport;
  try {
    const c = document.createElement('canvas');
    c.width = 2; c.height = 2;
    const data = c.toDataURL('image/avif');
    cachedAvifSupport = data.startsWith('data:image/avif');
  } catch (_) {
    cachedAvifSupport = false;
  }
  return cachedAvifSupport;
}

export async function renderImageWithOptions(img, opts = {}) {
  const {
    targetFormat = 'webp',
    quality = 0.85,
    resizeMode = 'keep', // 'keep' | 'percent' | 'width' | 'height' | 'exact'
    scalePercent = 100,
    targetWidth = img.naturalWidth,
    targetHeight = img.naturalHeight,
    rotate = 0,
    flipH = false,
    flipV = false,
    cropRatio = 'free', // 'free' | '1:1' | '16:9' | '9:16' | '4:3' | '3:4'
    brightness = 100,
    contrast = 100,
    saturate = 100,
    hue = 0,
    grayscale = false,
    invert = false,
    blur = 0,
    radius = 0,
    bgColor = '#ffffff',
    watermarkText = '',
    watermarkOpacity = 0.45,
    watermarkSize = 28,
    watermarkColor = '#ffffff',
    watermarkPos = 'bottom-right',
    watermarkTile = false,
    watermarkImg = null
  } = opts;

  const srcW = img.naturalWidth;
  const srcH = img.naturalHeight;

  // Step 1: Center crop to ratio if requested
  let sx = 0, sy = 0, sw = srcW, sh = srcH;
  if (cropRatio && cropRatio !== 'free') {
    const [rw, rh] = cropRatio.split(':').map(Number);
    if (rw > 0 && rh > 0) {
      const targetAspect = rw / rh;
      const srcAspect = srcW / srcH;
      if (srcAspect > targetAspect) {
        sw = Math.round(srcH * targetAspect);
        sx = Math.round((srcW - sw) / 2);
      } else {
        sh = Math.round(srcW / targetAspect);
        sy = Math.round((srcH - sh) / 2);
      }
    }
  }

  // Step 2: Determine scaled size
  let dw = sw, dh = sh;
  if (resizeMode === 'percent') {
    const f = Math.max(0.05, (Number(scalePercent) || 100) / 100);
    dw = Math.max(1, Math.round(sw * f));
    dh = Math.max(1, Math.round(sh * f));
  } else if (resizeMode === 'width' && Number(targetWidth) > 0) {
    dw = Math.max(1, Math.round(Number(targetWidth)));
    dh = Math.max(1, Math.round((dw / sw) * sh));
  } else if (resizeMode === 'height' && Number(targetHeight) > 0) {
    dh = Math.max(1, Math.round(Number(targetHeight)));
    dw = Math.max(1, Math.round((dh / sh) * sw));
  } else if (resizeMode === 'exact' && Number(targetWidth) > 0 && Number(targetHeight) > 0) {
    dw = Math.max(1, Math.round(Number(targetWidth)));
    dh = Math.max(1, Math.round(Number(targetHeight)));
  }

  const rot = ((Number(rotate) || 0) % 360 + 360) % 360;
  const swap = rot === 90 || rot === 270;
  const cw = swap ? dh : dw;
  const ch = swap ? dw : dh;

  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');

  if (targetFormat === 'jpeg' || targetFormat === 'bmp') {
    ctx.fillStyle = bgColor || '#ffffff';
    ctx.fillRect(0, 0, cw, ch);
  }

  ctx.save();
  if (radius > 0) {
    const r = Math.min(Number(radius), cw / 2, ch / 2);
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.arcTo(cw, 0, cw, ch, r);
    ctx.arcTo(cw, ch, 0, ch, r);
    ctx.arcTo(0, ch, 0, 0, r);
    ctx.arcTo(0, 0, cw, 0, r);
    ctx.closePath();
    ctx.clip();
  }

  ctx.translate(cw / 2, ch / 2);
  ctx.rotate((rot * Math.PI) / 180);
  ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);

  const filters = [];
  if (brightness !== 100) filters.push(`brightness(${brightness}%)`);
  if (contrast !== 100) filters.push(`contrast(${contrast}%)`);
  if (saturate !== 100) filters.push(`saturate(${saturate}%)`);
  if (hue !== 0) filters.push(`hue-rotate(${hue}deg)`);
  if (grayscale) filters.push('grayscale(100%)');
  if (invert) filters.push('invert(100%)');
  if (blur > 0) filters.push(`blur(${blur}px)`);
  ctx.filter = filters.length ? filters.join(' ') : 'none';

  ctx.drawImage(img, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh);
  ctx.restore();

  // Watermark text
  const wm = String(watermarkText || '').trim();
  if (wm) {
    ctx.save();
    ctx.globalAlpha = Math.max(0.05, Math.min(1, Number(watermarkOpacity) || 0.45));
    const fontSize = Math.max(10, Math.round(Number(watermarkSize) || 28));
    ctx.font = `600 ${fontSize}px system-ui, "Microsoft YaHei", sans-serif`;
    ctx.fillStyle = watermarkColor || '#ffffff';
    ctx.textBaseline = 'middle';
    if (watermarkTile) {
      const stepX = Math.max(140, ctx.measureText(wm).width + fontSize * 2.5);
      const stepY = Math.max(96, fontSize * 4);
      ctx.translate(cw / 2, ch / 2);
      ctx.rotate(-Math.PI / 6);
      const span = Math.max(cw, ch) * 1.6;
      for (let y = -span; y <= span; y += stepY) {
        for (let x = -span; x <= span; x += stepX) {
          ctx.fillText(wm, x, y);
        }
      }
    } else {
      const pad = Math.max(14, Math.round(fontSize * 0.6));
      const metrics = ctx.measureText(wm);
      let x = pad;
      let y = pad + fontSize / 2;
      if (watermarkPos.includes('right')) x = cw - metrics.width - pad;
      else if (watermarkPos.includes('center-x') || watermarkPos === 'center') x = (cw - metrics.width) / 2;
      if (watermarkPos.includes('bottom')) y = ch - pad - fontSize / 2;
      else if (watermarkPos === 'center') y = ch / 2;
      ctx.fillText(wm, Math.max(4, x), Math.max(fontSize / 2, y));
    }
    ctx.restore();
  }

  // Watermark image
  if (watermarkImg) {
    ctx.save();
    ctx.globalAlpha = Math.max(0.05, Math.min(1, Number(watermarkOpacity) || 0.45));
    const maxW = cw * 0.24;
    const scale = Math.min(1, maxW / watermarkImg.naturalWidth);
    const iw = watermarkImg.naturalWidth * scale;
    const ih = watermarkImg.naturalHeight * scale;
    const pad = Math.max(12, Math.round(cw * 0.02));
    let x = cw - iw - pad;
    let y = ch - ih - pad;
    if (watermarkPos.includes('left')) x = pad;
    else if (watermarkPos === 'center') x = (cw - iw) / 2;
    if (watermarkPos.includes('top')) y = pad;
    else if (watermarkPos === 'center') y = (ch - ih) / 2;
    ctx.drawImage(watermarkImg, x, y, iw, ih);
    ctx.restore();
  }

  return canvas;
}

export async function encodeCanvasOutput(canvas, formatId, quality = 0.85, buildIcoFn = null) {
  if (formatId === 'bmp') {
    const bytes = canvasToBmpBytes(canvas);
    return { blob: new Blob([bytes], { type: 'image/bmp' }), ext: 'bmp', mime: 'image/bmp' };
  }
  if (formatId === 'ico') {
    const sizes = [16, 32, 48, 64, 128, 256];
    const items = [];
    for (const s of sizes) {
      const sub = document.createElement('canvas');
      sub.width = s; sub.height = s;
      const sc = sub.getContext('2d');
      const aspect = canvas.width / canvas.height;
      let dw = s, dh = s, dx = 0, dy = 0;
      if (aspect > 1) { dh = s / aspect; dy = (s - dh) / 2; }
      else if (aspect < 1) { dw = s * aspect; dx = (s - dw) / 2; }
      sc.drawImage(canvas, dx, dy, dw, dh);
      const pngBlob = await canvasToBlob(sub, 'image/png', 1);
      items.push({ width: s, height: s, pngBytes: new Uint8Array(await pngBlob.arrayBuffer()) });
    }
    const blob = buildIcoFn(items);
    return { blob, ext: 'ico', mime: 'image/x-icon' };
  }
  if (formatId === 'png') {
    return { blob: await canvasToBlob(canvas, 'image/png', 1), ext: 'png', mime: 'image/png' };
  }
  if (formatId === 'jpeg') {
    return { blob: await canvasToBlob(canvas, 'image/jpeg', quality), ext: 'jpg', mime: 'image/jpeg' };
  }
  if (formatId === 'avif') {
    if (!detectAvifEncodeSupport()) {
      throw new Error('当前浏览器不支持原生 AVIF 编码，请改选 WebP 或 JPEG');
    }
    const blob = await canvasToBlob(canvas, 'image/avif', quality);
    if (!blob.type.includes('avif')) {
      throw new Error('当前浏览器不支持原生 AVIF 编码，请改选 WebP 或 JPEG');
    }
    return { blob, ext: 'avif', mime: 'image/avif' };
  }
  // default webp
  return { blob: await canvasToBlob(canvas, 'image/webp', quality), ext: 'webp', mime: 'image/webp' };
}
