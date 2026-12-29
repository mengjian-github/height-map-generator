// Luminance height field from a picture, entirely local: the picture's
// grayscale becomes elevation, stretched by the black/white points, softened
// by blur passes, optionally inverted so dark sits high.

export interface ImageMapOptions {
  /** Percent of the darkest pixels clamped to 0. */
  blackpoint: number;
  /** Percent of the brightest pixels clamped to 1. */
  whitepoint: number;
  /** Box-blur passes to soften pixel noise. */
  blur: number;
  /** Dark means high when true. */
  invert: boolean;
  width: number;
  height: number;
}

/** One channel's mean brightness per source pixel, 0..1. */
export function luminance(src: ImageData): Float32Array {
  const { width, height, data } = src;
  const out = new Float32Array(width * height);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    // Rec. 709 luma, in the 0..255 range the picture arrives in.
    out[i] = (0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2]) / 255;
  }
  return out;
}

/** Box-average resample of one channel to outW x outH. */
export function resample(src: Float32Array, sw: number, sh: number, outW: number, outH: number): Float32Array {
  const out = new Float32Array(outW * outH);
  for (let y = 0; y < outH; y++) {
    const y0 = Math.floor((y * sh) / outH);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * sh) / outH));
    for (let x = 0; x < outW; x++) {
      const x0 = Math.floor((x * sw) / outW);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * sw) / outW));
      let sum = 0;
      let n = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          sum += src[sy * sw + sx];
          n++;
        }
      }
      out[y * outW + x] = sum / (n || 1);
    }
  }
  return out;
}

/** In-place box blur of one channel (edge-clamped), one pass. */
export function boxBlur1(field: Float32Array, w: number, h: number): void {
  const row = new Float32Array(w);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    for (let x = 0; x < w; x++) {
      const a = field[o + Math.max(0, x - 1)];
      const b = field[o + x];
      const c = field[o + Math.min(w - 1, x + 1)];
      row[x] = (a + b + c) / 3;
    }
    for (let x = 0; x < w; x++) field[o + x] = row[x];
  }
  const col = new Float32Array(h);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      const a = field[Math.max(0, y - 1) * w + x];
      const b = field[y * w + x];
      const c = field[Math.min(h - 1, y + 1) * w + x];
      col[y] = (a + b + c) / 3;
    }
    for (let y = 0; y < h; y++) field[y * w + x] = col[y];
  }
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Percentile bounds from a subsample of the histogram, so a picture with one
 * saturated corner still spreads across the full 0..1 range. */
function percentileBounds(field: Float32Array, blackpoint: number, whitepoint: number): { lo: number; hi: number } {
  const step = Math.max(1, Math.floor(field.length / 20000));
  const bins = new Uint32Array(256);
  for (let i = 0; i < field.length; i += step) bins[Math.min(255, Math.max(0, Math.round(field[i] * 255)))]++;
  let total = 0;
  for (let i = 0; i < 256; i++) total += bins[i];
  const loCut = (total * clamp01(blackpoint / 100)) / 2;
  const hiCut = (total * clamp01(whitepoint / 100)) / 2;
  let acc = 0;
  let lo = 0;
  for (let i = 0; i < 256; i++) {
    acc += bins[i];
    if (acc >= loCut) {
      lo = i / 255;
      break;
    }
  }
  acc = 0;
  let hi = 255 / 255;
  for (let i = 255; i >= 0; i--) {
    acc += bins[i];
    if (acc >= hiCut) {
      hi = i / 255;
      break;
    }
  }
  if (hi - lo < 0.01) hi = lo + 0.01;
  return { lo, hi };
}

/** The picture's height field at outW x outH, normalized to 0..1. */
export function imageHeightField(src: ImageData, opts: ImageMapOptions): Float32Array {
  const outW = Math.max(16, Math.min(4096, Math.round(opts.width)));
  const outH = Math.max(16, Math.min(4096, Math.round(opts.height)));
  let field = resample(luminance(src), src.width, src.height, outW, outH);
  const passes = Math.max(0, Math.min(10, Math.round(opts.blur)));
  for (let i = 0; i < passes; i++) boxBlur1(field, outW, outH);
  const { lo, hi } = percentileBounds(field, opts.blackpoint, opts.whitepoint);
  for (let i = 0; i < field.length; i++) {
    let v = (field[i] - lo) / (hi - lo);
    v = clamp01(v);
    field[i] = opts.invert ? 1 - v : v;
  }
  return field;
}
