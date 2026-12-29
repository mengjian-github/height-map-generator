// Shared local engine for Height Map Generator: seeded terrain noise,
// grayscale PNG encoding and read-back verification. Runs in the browser only.

// ---------- deterministic seed -> pseudo random ----------

function xmur3(str: string): () => number {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  };
}

function mulberry32(a: number): () => number {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- value noise + FBM (tileable in x) ----------

function makeNoise(rand: () => number, gridSize: number) {
  const size = gridSize;
  const vals = new Float32Array(size * size);
  for (let i = 0; i < vals.length; i++) vals[i] = rand();
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const at = (ix: number, iy: number) => vals[((iy % size) + size) % size * size + ((ix % size) + size) % size];
  return (x: number, y: number) => {
    const fx = x * size;
    const fy = y * size;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = smooth(fx - x0);
    const ty = smooth(fy - y0);
    const a = at(x0, y0);
    const b = at(x0 + 1, y0);
    const c = at(x0, y0 + 1);
    const d = at(x0 + 1, y0 + 1);
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
  };
}

export interface TerrainOptions {
  seed: string;
  scale: number; // feature size in samples (higher = broader landforms)
  octaves: number;
  roughness: number; // 0..1 persistence of finer layers
  width: number;
  height: number;
}

export function terrainField(opts: TerrainOptions): Float32Array {
  const { seed, scale, octaves, roughness, width, height } = opts;
  const rand = mulberry32(xmur3(seed || "height-map-generator")());
  const out = new Float32Array(width * height);
  let amp = 1;
  let total = 0;
  const layers: Array<{ n: (x: number, y: number) => number; freq: number; amp: number }> = [];
  for (let o = 0; o < Math.max(1, Math.round(octaves)); o++) {
    layers.push({ n: makeNoise(rand, 64), freq: Math.pow(2, o), amp });
    total += amp;
    amp *= Math.max(0.05, Math.min(1, roughness));
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let v = 0;
      const nx = x / Math.max(2, scale);
      const ny = y / Math.max(2, scale);
      for (const l of layers) v += l.n(nx * l.freq, ny * l.freq) * l.amp;
      out[y * width + x] = v / total;
    }
  }
  // normalise to 0..1
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < out.length; i++) {
    if (out[i] < min) min = out[i];
    if (out[i] > max) max = out[i];
  }
  const span = max > min ? max - min : 1;
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - min) / span;
  return out;
}

// ---------- PNG encoding (grayscale, color type 0) ----------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

// zlib stream made only of stored (uncompressed) deflate blocks.
function zlibStore(raw: Uint8Array): Uint8Array {
  const maxBlock = 65535;
  const blocks = Math.max(1, Math.ceil(raw.length / maxBlock));
  const out = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  const dv = new DataView(out.buffer);
  let p = 0;
  out[p++] = 0x78;
  out[p++] = 0x01;
  let off = 0;
  for (let b = 0; b < blocks; b++) {
    const len = Math.min(maxBlock, raw.length - off);
    const last = b === blocks - 1 ? 1 : 0;
    out[p++] = last;
    out[p++] = len & 0xff;
    out[p++] = (len >> 8) & 0xff;
    out[p++] = ~len & 0xff;
    out[p++] = (~len >> 8) & 0xff;
    out.set(raw.subarray(off, off + len), p);
    p += len;
    off += len;
  }
  dv.setUint32(p, adler32(raw));
  return out.subarray(0, p + 4);
}

// PNG chunks use CRC-32. The zlib trailer covers the uncompressed scanlines with Adler-32.
function adler32(bytes: Uint8Array, previous = 1): number {
  let a = previous & 65535;
  let b = previous >>> 16;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

// Validate exactly the single-IDAT, stored-block layout emitted below.
// Walk each row including its filter byte without allocating a second image.
function validPayload(bytes: Uint8Array, width: number, height: number, depth: number): boolean {
  if (!width || !height || width > 4096 || height > 4096 || bytes.length < 68) return false;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = 41 + dv.getUint32(33);
  if (end + 16 !== bytes.length || dv.getUint32(37) !== 0x49444154 ||
      dv.getUint32(end + 4) !== 0 || dv.getUint32(end + 8) !== 0x49454e44 ||
      dv.getUint32(end + 12) !== 0xae426082 || dv.getUint32(29) !== crc32(bytes.subarray(12, 29)) ||
      dv.getUint32(end) !== crc32(bytes.subarray(37, end)) || dv.getUint16(41) !== 0x7801 ||
      bytes[26] || bytes[27] || bytes[28]) return false;
  const stride = width * (depth / 8) + 1;
  let p = 43, total = 0, checksum = 1;
  while (p + 5 <= end - 4) {
    const flag = bytes[p++];
    const len = dv.getUint16(p, true);
    if (flag > 1 || len === 0 || (len ^ dv.getUint16(p + 2, true)) !== 65535) return false;
    p += 4;
    if (p + len > end - 4) return false;
    for (let i = (stride - total % stride) % stride; i < len; i += stride) {
      if (bytes[p + i] !== 0) return false;
    }
    checksum = adler32(bytes.subarray(p, p + len), checksum);
    total += len;
    p += len;
    if (flag === 1) return p === end - 4 && total === stride * height && checksum === dv.getUint32(p);
  }
  return false;
}

export interface EncodeResult {
  bytes: Uint8Array;
  width: number;
  height: number;
  bitDepth: number;
  min: number;
  max: number;
}

/**
 * Encode a 0..1 height field as a genuine grayscale PNG (colour type 0).
 * depth 8: one byte per pixel; depth 16: big-endian 16-bit samples.
 */
export function encodeGrayscalePng(field: Float32Array, width: number, height: number, depth: 8 | 16): EncodeResult {
  const maxVal = depth === 8 ? 255 : 65535;
  let min = 1;
  let max = 0;
  const bytesPer = depth === 8 ? 1 : 2;
  const stride = width * bytesPer;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter type: none
    for (let x = 0; x < width; x++) {
      const v = Math.max(0, Math.min(1, field[y * width + x]));
      if (v < min) min = v;
      if (v > max) max = v;
      const s = Math.round(v * maxVal);
      const o = y * (stride + 1) + 1 + x * bytesPer;
      if (depth === 8) raw[o] = s;
      else {
        raw[o] = (s >> 8) & 0xff;
        raw[o + 1] = s & 0xff;
      }
    }
  }

  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = depth;
  ihdr[9] = 0; // colour type: grayscale
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const parts = [sig, chunk("IHDR", ihdr), chunk("IDAT", zlibStore(raw)), chunk("IEND", new Uint8Array(0))];
  const len = parts.reduce((n, p) => n + p.length, 0);
  const bytes = new Uint8Array(len);
  let p = 0;
  for (const part of parts) {
    bytes.set(part, p);
    p += part.length;
  }
  return { bytes, width, height, bitDepth: depth, min, max };
}

// ---------- read-back verification ----------

export interface ReadBack {
  ok: boolean;
  width?: number;
  height?: number;
  bitDepth?: number;
  colorType?: number;
  reason?: string;
}

/** Parse the encoded bytes and confirm the PNG header really carries the
 * intended width, height, grayscale bit depth. Runs on the finished file. */
export function verifyPng(bytes: Uint8Array, wantW: number, wantH: number, wantDepth: 8 | 16): ReadBack {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 33) return { ok: false, reason: "file-too-short" };
  for (let i = 0; i < 8; i++) if (bytes[i] !== sig[i]) return { ok: false, reason: "not-a-png" };
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(8) !== 13) return { ok: false, reason: "no-ihdr" };
  const type = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  if (type !== "IHDR") return { ok: false, reason: "no-ihdr" };
  const width = dv.getUint32(16);
  const height = dv.getUint32(20);
  const bitDepth = bytes[24];
  const colorType = bytes[25];
  if (width !== wantW || height !== wantH) return { ok: false, width, height, bitDepth, colorType, reason: "size-mismatch" };
  if (bitDepth !== wantDepth || colorType !== 0) return { ok: false, width, height, bitDepth, colorType, reason: "depth-mismatch" };
  if (!validPayload(bytes, width, height, bitDepth)) return { ok: false, reason: "invalid-payload" };
  return { ok: true, width, height, bitDepth, colorType };
}

// ---------- image luminance helpers ----------

/** Load a File, decode it locally and return a grayscale 0..1 field at the
 * requested output grid (resampled by the browser). Throws on bad input. */
export async function imageToField(
  file: File,
  outW: number,
  outH: number,
  opts: { blackpoint: number; whitepoint: number; blur: number; invert: boolean },
): Promise<Float32Array> {
  const MAX_INPUT_BYTES = 20 * 1024 * 1024;
  if (file.size > MAX_INPUT_BYTES) throw new Error("File is larger than the 20 MB local limit. Export a smaller copy and try again.");
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("This file could not be decoded as a PNG, JPEG or WebP picture."));
      el.src = url;
    });
    if (!img.naturalWidth || !img.naturalHeight) throw new Error("The decoded picture has no pixels to read.");
    if (img.naturalWidth * img.naturalHeight > 40_000_000)
      throw new Error("That picture is larger than the 40-megapixel local processing limit.");
    const cv = document.createElement("canvas");
    cv.width = outW;
    cv.height = outH;
    const ctx = cv.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("This browser blocked the 2D drawing context, so the picture cannot be read.");
    ctx.drawImage(img, 0, 0, outW, outH);
    const data = ctx.getImageData(0, 0, outW, outH).data;
    let field: Float32Array<ArrayBufferLike> = new Float32Array(outW * outH);
    const bp = Math.max(0, Math.min(1, opts.blackpoint / 100));
    const wpRaw = Math.max(0, Math.min(1, opts.whitepoint / 100));
    const wp = Math.max(bp + 0.01, wpRaw);
    for (let i = 0; i < outW * outH; i++) {
      const r = data[i * 4] / 255;
      const g = data[i * 4 + 1] / 255;
      const b = data[i * 4 + 2] / 255;
      let v = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (opts.invert) v = 1 - v;
      v = (v - bp) / (wp - bp);
      field[i] = Math.max(0, Math.min(1, v));
    }
    let passes = Math.round(opts.blur);
    if (passes > 0) {
      for (let p = 0; p < passes; p++) field = boxBlur(field, outW, outH);
    }
    return field;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function boxBlur(field: Float32Array, w: number, h: number): Float32Array {
  const tmp = new Float32Array(field.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const l = field[y * w + Math.max(0, x - 1)];
      const r = field[y * w + Math.min(w - 1, x + 1)];
      tmp[i] = (l + field[i] + r) / 3;
    }
  }
  const out = new Float32Array(field.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const u = tmp[Math.max(0, y - 1) * w + x];
      const d = tmp[Math.min(h - 1, y + 1) * w + x];
      out[i] = (u + tmp[i] + d) / 3;
    }
  }
  return out;
}
