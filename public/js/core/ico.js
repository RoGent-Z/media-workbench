// Zero-dependency multi-size ICO container builder (PNG-in-ICO, Vista+ standard).

export function buildIcoBytes(images) {
  // images: Array<{ width: number, height: number, pngBytes: Uint8Array }>
  const count = images.length;
  const headerSize = 6 + count * 16;
  let total = headerSize;
  for (const img of images) total += img.pngBytes.byteLength;

  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint16(0, 0, true);     // reserved
  view.setUint16(2, 1, true);     // type: 1 = ICO
  view.setUint16(4, count, true); // image count

  let dataOffset = headerSize;
  for (let i = 0; i < count; i += 1) {
    const img = images[i];
    const dirOffset = 6 + i * 16;
    const w = img.width >= 256 ? 0 : img.width;
    const h = img.height >= 256 ? 0 : img.height;
    out[dirOffset] = w;
    out[dirOffset + 1] = h;
    out[dirOffset + 2] = 0; // color count
    out[dirOffset + 3] = 0; // reserved
    view.setUint16(dirOffset + 4, 1, true);  // planes
    view.setUint16(dirOffset + 6, 32, true); // bpp
    view.setUint32(dirOffset + 8, img.pngBytes.byteLength, true);
    view.setUint32(dirOffset + 12, dataOffset, true);
    out.set(img.pngBytes, dataOffset);
    dataOffset += img.pngBytes.byteLength;
  }
  return out;
}

export function buildIcoBlob(images) {
  return new Blob([buildIcoBytes(images)], { type: 'image/x-icon' });
}
