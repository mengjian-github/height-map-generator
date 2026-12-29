"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { UiStrings } from "@/lib/ui-strings";
import { encodeGrayscalePng, verifyPng } from "@/lib/heightmap-png";
import { imageHeightField } from "@/lib/heightmap-image";
import { Fields, Field, PrimaryAction, ToolFrame, Dropzone } from "@/components/Layout";

type Depth = 8 | 16;
type Source = { name: string; width: number; height: number; data: ImageData; isSample: boolean };

interface Readout {
  source: { width: number; height: number };
  width: number;
  height: number;
  bitDepth: Depth;
  min: number;
  max: number;
}

const DEFAULTS = { blackpoint: 0, whitepoint: 100, blur: 1, invert: false, width: 512, height: 512 };
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_PIXELS = 40_000_000;

function paintField(canvas: HTMLCanvasElement, field: Float32Array, w: number, h: number, shaded: boolean, lightDeg: number) {
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  const img = ctx.createImageData(w, h);
  const data = img.data;
  const az = (lightDeg * Math.PI) / 180;
  const lx = Math.cos(az);
  const ly = Math.sin(az);
  const heightScale = Math.max(w, h) / 6;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let r: number;
      let g: number;
      let b: number;
      if (shaded) {
        const xl = field[y * w + Math.max(0, x - 1)];
        const xr = field[y * w + Math.min(w - 1, x + 1)];
        const yu = field[Math.max(0, y - 1) * w + x];
        const yd = field[Math.min(h - 1, y + 1) * w + x];
        const nx = (xl - xr) * heightScale;
        const ny = (yu - yd) * heightScale;
        const nz = 1;
        const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        const lambert = Math.max(0, (nx * lx + ny * ly + nz) / (len * Math.sqrt(lx * lx + ly * ly + 1)));
        const v = field[i];
        const light = 0.35 + 0.65 * lambert;
        r = Math.round(255 * Math.min(1, (0.22 + 0.6 * v) * light + 0.06));
        g = Math.round(255 * Math.min(1, (0.26 + 0.62 * v) * light + 0.08));
        b = Math.round(255 * Math.min(1, (0.22 + 0.52 * v) * light + 0.09));
      } else {
        const v = Math.round(Math.max(0, Math.min(1, field[i])) * 255);
        r = g = b = v;
      }
      const o = i * 4;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return true;
}

/** A procedural grayscale landscape the visitor can convert without a file of their own. */
function sampleImageData(): ImageData {
  const w = 640;
  const h = 400;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no-canvas");
  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const v = y / h;
      // Rolling ridges: a few overlapping sines plus a soft valley floor.
      let s = 0.5;
      s += 0.22 * Math.sin(u * 9.3 + Math.sin(v * 4.1) * 1.6);
      s += 0.14 * Math.sin(u * 21.7 + v * 11.3);
      s += 0.08 * Math.sin(u * 41.2 + Math.cos(v * 17.4) * 2.2);
      s -= 0.25 * Math.exp(-(((u - 0.42) ** 2) / 0.02 + ((v - 0.72) ** 2) / 0.01));
      s = Math.max(0.02, Math.min(0.98, s));
      const gray = Math.round(s * 255);
      const o = (y * w + x) * 4;
      d[o] = d[o + 1] = d[o + 2] = gray;
      d[o + 3] = 255;
    }
  }
  return img;
}

export default function HeightmapImageStudio({ t }: { t: UiStrings }) {
  const [source, setSource] = useState<Source | null>(null);
  const [blackpoint, setBlackpoint] = useState(DEFAULTS.blackpoint);
  const [whitepoint, setWhitepoint] = useState(DEFAULTS.whitepoint);
  const [blur, setBlur] = useState(DEFAULTS.blur);
  const [invert, setInvert] = useState(DEFAULTS.invert);
  const [width, setWidth] = useState(DEFAULTS.width);
  const [height, setHeight] = useState(DEFAULTS.height);
  const [depth, setDepth] = useState<Depth>(8);
  const [state, setState] = useState<"idle" | "working" | "success" | "error">("idle");
  const [readout, setReadout] = useState<Readout | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shaded, setShaded] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const grayRef = useRef<HTMLCanvasElement>(null);
  const shadedRef = useRef<HTMLCanvasElement>(null);
  const fieldRef = useRef<Float32Array | null>(null);
  const srcRef = useRef<Source | null>(null);
  const pngRef = useRef<{ blob: Blob; name: string } | null>(null);
  const [light, setLight] = useState(315);

  const drawViews = useCallback((field: Float32Array, w: number, h: number, lightDeg: number) => {
    if (grayRef.current) paintField(grayRef.current, field, w, h, false, lightDeg);
    if (shaded && shadedRef.current) paintField(shadedRef.current, field, w, h, true, lightDeg);
  }, [shaded]);

  const work = useRef(0);
  const invalidate = useCallback(() => {
    work.current += 1;
    pngRef.current = null;
    fieldRef.current = null;
    setReadout(null);
    setState("idle");
    setError(null);
  }, []);

  useEffect(() => {
    if (state === "success" && readout && fieldRef.current) {
      drawViews(fieldRef.current, readout.width, readout.height, light);
    }
  }, [drawViews, light, readout, state]);

  const loadImageData = useCallback(
    async (data: ImageData, name: string, isSample: boolean) => {
      const src: Source = { name, width: data.width, height: data.height, data, isSample };
      srcRef.current = src;
      setSource(src);
      setError(null);
      const w = Math.max(16, Math.min(2048, data.width));
      const h = Math.max(16, Math.min(2048, Math.round((w * data.height) / Math.max(1, data.width))));
      setWidth(w);
      setHeight(h);
      setState("idle");
      return { width: w, height: h };
    },
    [],
  );

  const acceptFile = useCallback(
    async (file: File) => {
      invalidate();
      const ticket = work.current;
      srcRef.current = null;
      setSource(null);
      if (file.size > MAX_BYTES) {
        setError(formatLimit(t.imageError));
        return;
      }
      if (!/^(image\/(png|jpeg|webp))$/.test(file.type)) {
        setError(formatLimit(t.imageError));
        return;
      }
      setState("working");
      try {
        const bitmap = await createImageBitmap(file);
        if (ticket !== work.current) { bitmap.close(); return; }
        if (bitmap.width * bitmap.height > MAX_PIXELS) {
          bitmap.close();
          setError(formatLimit(t.imageError));
          setState("error");
          return;
        }
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) { bitmap.close(); throw new Error("no-canvas"); }
        ctx.drawImage(bitmap, 0, 0);
        const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
        bitmap.close();
        await loadImageData(data, file.name, false);
      } catch {
        if (ticket !== work.current) return;
        setState("error");
        setError(formatLimit(t.imageError));
      }
    },
    [loadImageData, invalidate, t.imageError],
  );

  const convert = useCallback((override?: { width?: number; height?: number }) => {
    if (state === "working") return;
    let src = srcRef.current;
    if (!src) {
      // No file yet: convert the built-in sample so the tool always has an answer.
      const data = sampleImageData();
      src = { name: "sample-landscape.png", width: data.width, height: data.height, data, isSample: true };
      srcRef.current = src;
      setSource(src);
      setError(null);
    }
    const w = Math.max(16, Math.min(4096, Math.round(override?.width ?? width)));
    const h = Math.max(16, Math.min(4096, Math.round(override?.height ?? height)));
    setState("working");
    setError(null);
    const ticket = ++work.current;
    setTimeout(() => {
      if (ticket !== work.current) return;
      try {
        const field = imageHeightField(src.data, { blackpoint, whitepoint, blur, invert, width: w, height: h });
        const enc = encodeGrayscalePng(field, w, h, depth);
        const check = verifyPng(enc.bytes, w, h, depth);
        if (!check.ok) throw new Error("readback-failed");
        fieldRef.current = field;
        const base = src.isSample ? "sample-landscape" : src.name.replace(/\.[a-z0-9]+$/i, "").replace(/[^a-z0-9_-]+/gi, "-").toLowerCase() || "heightmap";
        pngRef.current = { blob: new Blob([enc.bytes as unknown as BlobPart], { type: "image/png" }), name: `${base}-heightmap-${w}x${h}-${depth}bit.png` };
        let min = 1;
        let max = 0;
        for (let i = 0; i < field.length; i++) {
          if (field[i] < min) min = field[i];
          if (field[i] > max) max = field[i];
        }
        setReadout({ source: { width: src.width, height: src.height }, width: w, height: h, bitDepth: depth, min, max });
        setState("success");
      } catch {
        setState("error");
        setError(t.imageError);
      }
    }, 10);
  }, [blackpoint, whitepoint, blur, invert, width, height, depth, state, t.imageError]);

  const trySample = useCallback(() => {
    invalidate();
    void loadImageData(sampleImageData(), "sample-landscape.png", true).then(() => convert());
  }, [loadImageData, invalidate, convert]);

  const download = useCallback(() => {
    const png = pngRef.current;
    if (!png) return;
    setDownloading(true);
    try {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(png.blob);
      a.download = png.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } finally {
      setDownloading(false);
    }
  }, []);

  const clearSource = useCallback(() => {
    invalidate();
    srcRef.current = null;
    setSource(null);
  }, [invalidate]);

  const ready = source !== null;

  const resultBody =
    state === "success" && readout && fieldRef.current ? (
      <div className="hmg-result">
        <div className="hmg-views" data-state={shaded ? "shaded" : "grayscale"}>
          <div className="hmg-canvas-wrap">
            <canvas ref={grayRef} className="hmg-canvas" width={readout.width} height={readout.height} aria-label={t.outputLabel} role="img" hidden={shaded} />
            <canvas
              ref={shadedRef}
              className="hmg-canvas hmg-shaded"
              width={readout.width}
              height={readout.height}
              aria-label={t.shadedView}
              role="img"
              hidden={!shaded}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setLight(Math.round(((e.clientX - e.currentTarget.getBoundingClientRect().left) / Math.max(1, e.currentTarget.getBoundingClientRect().width)) * 360));
              }}
              onPointerMove={(e) => {
                if (e.buttons === 1) {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setLight(Math.round(((e.clientX - rect.left) / Math.max(1, rect.width)) * 360));
                }
              }}
            />
          </div>
          <div className="hmg-view-toggle">
            <button type="button" className={shaded ? "ss-secondary" : "ss-secondary is-active"} aria-pressed={!shaded} onClick={() => setShaded(false)}>
              {t.grayscaleView}
            </button>
            <button type="button" className={shaded ? "ss-secondary is-active" : "ss-secondary"} aria-pressed={shaded} onClick={() => setShaded(true)}>
              {t.shadedView}
            </button>
          </div>
          {shaded ? <p className="hmg-field-hint">{t.dragToRotate}</p> : null}
        </div>
        <div className="hmg-readout" aria-live="polite">
          <span>{t.imageDimensionsLabel}: {readout.source.width}×{readout.source.height}</span>
          <span>{t.outputLabel}: {readout.width}×{readout.height}</span>
          <span>{t.bitDepthLabel}: {readout.bitDepth === 8 ? t.depth8 : t.depth16}</span>
          <span>{t.minLabel}: {readout.min.toFixed(3)}</span>
          <span>{t.maxLabel}: {readout.max.toFixed(3)}</span>
          <span className="hmg-verified">✓ {t.verificationOk}</span>
        </div>
        <p className="hmg-manifest" data-tool-output="heightmap"><code>{JSON.stringify({ width: readout.width, height: readout.height, bitDepth: readout.bitDepth, min: Number(readout.min.toFixed(3)), max: Number(readout.max.toFixed(3)) })}</code></p>
        <p className="hmg-status" role="status">{t.imageDone}</p>
        <button type="button" className="ss-primary hmg-download" onClick={download} aria-busy={downloading || undefined}>
          {downloading ? t.downloadWaiting : t.downloadPng}
        </button>
      </div>
    ) : null;

  return (
    <div className="capability" data-capability="image-to-heightmap-converter" data-operation="convert" data-state={state}>
    <ToolFrame
      id="image-to-heightmap-tool"
      label={t.imageConvert}
      state={state}
      error={error ?? undefined}
      input={
        <div className="hmg-inputs">
          {source ? (
            <div className="hmg-file-line">
              <span className="hmg-file-name">{source.name} — {source.width}×{source.height}</span>
              <label className="ss-secondary hmg-file-choose">
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  data-tool-input="source"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void acceptFile(f);
                    e.target.value = "";
                  }}
                />
                {t.imageReplace}
              </label>
              <button type="button" className="ss-secondary" onClick={clearSource}>{t.imageClear}</button>
            </div>
          ) : (
            <div
              className="hmg-drop-wrap"
              onDragOver={(e) => { e.preventDefault(); if (!dragOver) setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const f = e.dataTransfer.files?.[0];
                if (f) void acceptFile(f);
              }}
            >
              <Dropzone
                over={dragOver}
                choose={t.imageChoose}
                file={
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    data-tool-input="source"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void acceptFile(f);
                      e.target.value = "";
                    }}
                  />
                }
              >
                <p className="hmg-drop-hint">{t.imageDropHint}</p>
                <p className="hmg-field-hint">{t.imageSourceHint}</p>
              </Dropzone>
            </div>
          )}
          <div className="hmg-sample-row">
            <button type="button" className="ss-secondary" data-shipsite-sample="image" onClick={trySample}>
              {t.imageSample}
            </button>
          </div>
          <details className="hmg-options">
            <summary>{t.terrainMoreOptions}</summary>
            <Fields columns={2}>
              <Field label={t.imageBlackpointLabel} htmlFor="hmg-bp" value={<output htmlFor="hmg-bp">{blackpoint}%</output>}>
                <input id="hmg-bp" data-tool-input="blackpoint" type="range" min={0} max={100} step={1} value={blackpoint} onChange={(e) => { invalidate(); setBlackpoint(Number(e.target.value)); }} />
              </Field>
              <Field label={t.imageWhitepointLabel} htmlFor="hmg-wp" value={<output htmlFor="hmg-wp">{whitepoint}%</output>}>
                <input id="hmg-wp" data-tool-input="whitepoint" type="range" min={0} max={300} step={1} value={whitepoint} onChange={(e) => { invalidate(); setWhitepoint(Number(e.target.value)); }} />
              </Field>
              <Field label={t.imageBlurLabel} htmlFor="hmg-blur" value={<output htmlFor="hmg-blur">{blur}</output>}>
                <input id="hmg-blur" data-tool-input="blur" type="range" min={0} max={10} step={1} value={blur} onChange={(e) => { invalidate(); setBlur(Number(e.target.value)); }} />
              </Field>
              <Field label={t.imageInvertLabel} htmlFor="hmg-img-invert">
                <select id="hmg-img-invert" data-tool-input="invert" value={invert ? "inverted" : "white-high"} onChange={(e) => { invalidate(); setInvert(e.target.value === "inverted"); }}>
                  <option value="white-high">{t.imageInvertWhite}</option>
                  <option value="inverted">{t.imageInvertLabel}</option>
                </select>
              </Field>
              <Field label={t.depthLabel} htmlFor="hmg-img-depth">
                <select id="hmg-img-depth" data-tool-input="depth" value={`${depth}-bit`} onChange={(e) => { invalidate(); setDepth(e.target.value === "16-bit" ? 16 : 8); }}>
                  <option value="8-bit">{t.depth8}</option>
                  <option value="16-bit">{t.depth16}</option>
                </select>
              </Field>
              <Fields columns={2}>
                <Field label={t.terrainWidthLabel} htmlFor="hmg-img-w">
                  <input id="hmg-img-w" data-tool-input="width" type="number" min={16} max={4096} value={width} onChange={(e) => { invalidate(); setWidth(Number(e.target.value)); }} />
                </Field>
                <Field label={t.terrainHeightLabel} htmlFor="hmg-img-h">
                  <input id="hmg-img-h" data-tool-input="height" type="number" min={16} max={4096} value={height} onChange={(e) => { invalidate(); setHeight(Number(e.target.value)); }} />
                </Field>
              </Fields>
            </Fields>
          </details>
          <div className="capability-actions">
            <PrimaryAction className="primary" data-jtbd-action="" aria-busy={state === "working" || undefined} onClick={() => convert()}>
              {state === "working" ? t.imageConvertWaiting : t.imageConvert}
            </PrimaryAction>
          </div>
        </div>
      }
      result={resultBody}
    />
    </div>
  );
}

function formatLimit(message: string): string {
  return message;
}
