// 최소 PNG 코덱 — 원본 픽셀 보존(keepOriginalPixels)에 정확한 픽셀 값이 필요해서 쓴다.
// nais3-personal의 @shared/png-pixels와 같은 역할 (이 앱은 fflate로 zlib만 빌린다).
// - 해독: 비인터레이스 PNG, 색상 타입 0(회색)·2(RGB)·3(팔레트)·4(회색+알파)·6(RGBA), 비트 깊이 8 (16은 상위 바이트만).
// - 인코딩: 필터 0, 색상 타입 6(RGBA), 비트 깊이 8.

import { unzlibSync, zlibSync } from "fflate";

export interface RgbaImage {
  data: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function u32be(bytes: Uint8Array, off: number): number {
  return (
    ((bytes[off] << 24) | (bytes[off + 1] << 16) | (bytes[off + 2] << 8) | bytes[off + 3]) >>> 0
  );
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crcData = new Uint8Array(4 + data.length);
  crcData.set(out.subarray(4, 8), 0);
  crcData.set(data, 4);
  view.setUint32(8 + data.length, crc32(crcData));
  return out;
}

/** PNG 바이트 → RGBA. 해독할 수 없으면 null (인터레이스·미지원 형식 등). */
export function decodePng(bytes: Uint8Array): RgbaImage | null {
  try {
    if (bytes.length < 8) return null;
    for (let i = 0; i < 8; i++) if (bytes[i] !== PNG_SIGNATURE[i]) return null;
    let pos = 8;
    let width = 0;
    let height = 0;
    let bitDepth = 8;
    let colorType = 6;
    let interlace = 0;
    const idat: Uint8Array[] = [];
    let palette: Uint8Array | null = null;
    let trns: Uint8Array | null = null;
    while (pos + 12 <= bytes.length) {
      const len = u32be(bytes, pos);
      const type = String.fromCharCode(
        bytes[pos + 4],
        bytes[pos + 5],
        bytes[pos + 6],
        bytes[pos + 7],
      );
      const data = bytes.subarray(pos + 8, pos + 8 + len);
      if (type === "IHDR") {
        width = u32be(data, 0);
        height = u32be(data, 4);
        bitDepth = data[8];
        colorType = data[9];
        interlace = data[12];
      } else if (type === "PLTE") {
        palette = data;
      } else if (type === "tRNS") {
        trns = data;
      } else if (type === "IDAT") {
        idat.push(data);
      } else if (type === "IEND") {
        break;
      }
      pos += 12 + len;
    }
    if (width <= 0 || height <= 0 || interlace !== 0) return null;
    if (![0, 2, 3, 4, 6].includes(colorType)) return null;
    if (bitDepth !== 8 && bitDepth !== 16 && !(colorType === 3 && [1, 2, 4, 8].includes(bitDepth)))
      return null;
    if (colorType === 3 && !palette) return null;

    const total = idat.reduce((s, c) => s + c.length, 0);
    const compressed = new Uint8Array(total);
    let off = 0;
    for (const c of idat) {
      compressed.set(c, off);
      off += c.length;
    }
    const raw = unzlibSync(compressed);

    const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 4 ? 2 : 4;
    // 필터의 bpp(픽셀당 바이트) — 16비트면 채널 수 × 2, 저비트면 1.
    const bpp = Math.max(1, Math.ceil((channels * bitDepth) / 8));
    const stride = Math.ceil((width * channels * bitDepth) / 8);
    if (raw.length < (stride + 1) * height) return null;

    // 필터 해제
    const pixels = new Uint8Array(stride * height);
    let prev = new Uint8Array(stride);
    for (let y = 0; y < height; y++) {
      const filter = raw[y * (stride + 1)];
      const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
      const out = pixels.subarray(y * stride, (y + 1) * stride);
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? out[i - bpp] : 0;
        const b = prev[i];
        const c = i >= bpp ? prev[i - bpp] : 0;
        let v = line[i];
        if (filter === 1) v = (v + a) & 0xff;
        else if (filter === 2) v = (v + b) & 0xff;
        else if (filter === 3) v = (v + ((a + b) >> 1)) & 0xff;
        else if (filter === 4) {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          v = (v + pr) & 0xff;
        } else if (filter !== 0) {
          return null;
        }
        out[i] = v;
      }
      prev = new Uint8Array(out);
    }

    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      const rowBase = y * stride;
      for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 4;
        if (colorType === 6) {
          if (bitDepth === 16) {
            const i = rowBase + x * 8;
            data[o] = pixels[i];
            data[o + 1] = pixels[i + 2];
            data[o + 2] = pixels[i + 4];
            data[o + 3] = pixels[i + 6];
          } else {
            const i = rowBase + x * 4;
            data[o] = pixels[i];
            data[o + 1] = pixels[i + 1];
            data[o + 2] = pixels[i + 2];
            data[o + 3] = pixels[i + 3];
          }
        } else if (colorType === 2) {
          if (bitDepth === 16) {
            const i = rowBase + x * 6;
            data[o] = pixels[i];
            data[o + 1] = pixels[i + 2];
            data[o + 2] = pixels[i + 4];
          } else {
            const i = rowBase + x * 3;
            data[o] = pixels[i];
            data[o + 1] = pixels[i + 1];
            data[o + 2] = pixels[i + 2];
          }
          data[o + 3] = 255;
        } else if (colorType === 0) {
          const g = bitDepth === 16 ? pixels[rowBase + x * 2] : readSampleAt(pixels, rowBase, x, bitDepth);
          data[o] = g;
          data[o + 1] = g;
          data[o + 2] = g;
          data[o + 3] = 255;
        } else if (colorType === 4) {
          if (bitDepth === 16) {
            const i = rowBase + x * 4;
            data[o] = pixels[i];
            data[o + 1] = pixels[i];
            data[o + 2] = pixels[i];
            data[o + 3] = pixels[i + 2];
          } else {
            const i = rowBase + x * 2;
            data[o] = pixels[i];
            data[o + 1] = pixels[i];
            data[o + 2] = pixels[i];
            data[o + 3] = pixels[i + 1];
          }
        } else {
          // 팔레트
          const idx = readSampleAt(pixels, rowBase, x, bitDepth);
          const pi = idx * 3;
          data[o] = palette![pi] ?? 0;
          data[o + 1] = palette![pi + 1] ?? 0;
          data[o + 2] = palette![pi + 2] ?? 0;
          data[o + 3] = trns && idx < trns.length ? trns[idx] : 255;
        }
      }
    }
    return { data, width, height };
  } catch {
    return null;
  }
}

/** 한 행 안에서 x번째 픽셀의 채널 값을 읽는다 (8비트 이하 전용). */
function readSampleAt(
  pixels: Uint8Array,
  rowBase: number,
  x: number,
  bitDepth: number,
): number {
  if (bitDepth === 8) return pixels[rowBase + x];
  const bitPos = x * bitDepth;
  const byte = pixels[rowBase + Math.floor(bitPos / 8)];
  const shift = 8 - bitDepth - (bitPos % 8);
  const mask = (1 << bitDepth) - 1;
  const v = (byte >> shift) & mask;
  return Math.round((v * 255) / mask);
}

/** RGBA → PNG 바이트 (필터 0, 색상 타입 6, 비트 깊이 8). */
export function encodePng(image: RgbaImage): Uint8Array {
  const { data, width, height } = image;
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    raw.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const compressed = zlibSync(raw, { level: 6 });
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8; // 비트 깊이
  ihdr[9] = 6; // 색상 타입 RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const sig = new Uint8Array(PNG_SIGNATURE);
  const parts = [sig, chunk("IHDR", ihdr), chunk("IDAT", compressed), chunk("IEND", new Uint8Array(0))];
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}
