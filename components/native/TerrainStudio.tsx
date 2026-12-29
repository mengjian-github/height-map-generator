"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UiStrings } from "@/lib/ui-strings";
import { encodeGrayscalePng, terrainField, verifyPng } from "@/lib/heightmap-png";
import { Fields, Field, PrimaryAction, ToolFrame } from "@/components/Layout";

type Depth = 8 | 16;

interface Readout {
  seed: string;
  width: number;
  height: number;
  bitDepth: Depth;
  min: number;
  max: number;
}

const DEFAULTS = { seed: "basalt-ridge", scale: 48, octaves: 5, roughness: 0.5, width: 512, height: 512 };
const SAMPLE = { seed: "basalt-ridge", scale: 48, octaves: 5, roughness: 0.5, width: 512, height: 512 };

/** Paint the height field as grayscale, or as a shaded relief whose light the visitor drags. */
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
        // Sage-to-stone relief ramp, tinted so the shading reads as terrain, not noise.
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

export default function TerrainStudio({ t }: { t: UiStrings }) {
  const [seed, setSeed] = useState(DEFAULTS.seed);
  const [scale, setScale] = useState(DEFAULTS.scale);
  const [octaves, setOctaves] = useState(DEFAULTS.octaves);
  const [roughness, setRoughness] = useState(DEFAULTS.roughness);
  const [width, setWidth] = useState(DEFAULTS.width);
  const [height, setHeight] = useState(DEFAULTS.height);
  const [depth, setDepth] = useState<Depth>(8);
  const [state, setState] = useState<"idle" | "working" | "success" | "error">("idle");
  const [readout, setReadout] = useState<Readout | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shaded, setShaded] = useState(false);
  const [light, setLight] = useState(315);
  const [downloading, setDownloading] = useState(false);
  const grayRef = useRef<HTMLCanvasElement>(null);
  const shadedRef = useRef<HTMLCanvasElement>(null);
  const draggingRef = useRef<{ x: number; deg: number } | null>(null);
  const fieldRef = useRef<Float32Array | null>(null);
  const pngRef = useRef<{ blob: Blob; name: string } | null>(null);

  const ready = seed.trim().length > 0;

  const drawViews = useCallback(
    (field: Float32Array, w: number, h: number, lightDeg: number) => {
      if (grayRef.current) paintField(grayRef.current, field, w, h, false, lightDeg);
      if (shaded && shadedRef.current) paintField(shadedRef.current, field, w, h, true, lightDeg);
    },
    [shaded],
  );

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

  const generate = useCallback((override?: { seed?: string; scale?: number; octaves?: number; roughness?: number; width?: number; height?: number }) => {
    const nextSeed = (override?.seed ?? seed).trim();
    const nextScale = override?.scale ?? scale;
    const nextOctaves = override?.octaves ?? octaves;
    const nextRoughness = override?.roughness ?? roughness;
    const nextWidth = override?.width ?? width;
    const nextHeight = override?.height ?? height;
    if (!nextSeed) {
      setError(t.terrainNotReady);
      setState("error");
      return;
    }
    const w = Math.max(16, Math.min(2048, Math.round(nextWidth)));
    const h = Math.max(16, Math.min(2048, Math.round(nextHeight)));
    const trimmed = nextSeed;
    setState("working");
    setError(null);
    // Let the working state paint before the synchronous noise pass.
    const ticket = ++work.current;
    setTimeout(() => {
      if (ticket !== work.current) return;
      try {
        const field = terrainField({ seed: trimmed, scale: nextScale, octaves: nextOctaves, roughness: nextRoughness, width: w, height: h });
        const enc = encodeGrayscalePng(field, w, h, depth);
        const check = verifyPng(enc.bytes, w, h, depth);
        if (!check.ok) throw new Error("readback-failed");
        fieldRef.current = field;
        pngRef.current = { blob: new Blob([enc.bytes as unknown as BlobPart], { type: "image/png" }), name: `${trimmed.replace(/[^a-z0-9_-]+/gi, "-").toLowerCase() || "heightmap"}-${w}x${h}-${depth}bit.png` };
        const r: Readout = { seed: trimmed, width: w, height: h, bitDepth: depth, min: Math.round(enc.min * 255) / 255, max: Math.round(enc.max * 255) / 255 };
        setReadout(r);
        setState("success");
      } catch {
        pngRef.current = null;
        setError(t.terrainError);
        setState("error");
      }
    }, 30);
  }, [seed, scale, octaves, roughness, width, height, depth, t]);

  const download = useCallback(() => {
    const png = pngRef.current;
    if (!png || downloading) return;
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
  }, [downloading]);

  const trySample = useCallback(() => {
    invalidate();
    setSeed(SAMPLE.seed);
    setScale(SAMPLE.scale);
    setOctaves(SAMPLE.octaves);
    setRoughness(SAMPLE.roughness);
    setWidth(SAMPLE.width);
    setHeight(SAMPLE.height);
    setShaded(false);
    generate({ ...SAMPLE });
  }, [generate, invalidate]);

  const onShadePointerDown = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    draggingRef.current = { x: e.clientX, deg: light };
    e.currentTarget.setPointerCapture(e.pointerId);
  }, [light]);
  const onShadePointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const drag = draggingRef.current;
      const field = fieldRef.current;
      const shade = shadedRef.current;
      if (!drag || !field || !shade || !readout) return;
      const deg = (((drag.deg + (e.clientX - drag.x) * 0.5) % 360) + 360) % 360;
      setLight(deg);
      paintField(shade, field, readout.width, readout.height, true, deg);
    },
    [readout?.width, readout?.height],
  );
  const onShadePointerUp = useCallback(() => {
    draggingRef.current = null;
  }, []);

  const showShaded = shaded && state === "success" && Boolean(fieldRef.current);
  const resultBody = useMemo(() => {
    if (state === "idle") return null;
    if (!readout) return null;
    return (
      <div className="hmg-result">
        <div className="hmg-view-tabs" role="group" aria-label={t.outputLabel}>
          <button type="button" className="ss-secondary hmg-view-tab" aria-pressed={!showShaded} onClick={() => setShaded(false)}>
            {t.grayscaleView}
          </button>
          <button type="button" className="ss-secondary hmg-view-tab" aria-pressed={showShaded} onClick={() => setShaded(true)}>
            {t.shadedView}
          </button>
        </div>
        <div className="hmg-canvas-wrap">
          <canvas ref={grayRef} className="hmg-canvas" aria-label={`${readout.width}×${readout.height} grayscale height map`} style={{ display: showShaded ? "none" : undefined }} />
          {showShaded ? (
            <canvas
              ref={shadedRef}
              className="hmg-canvas"
              aria-label={`${readout.width}×${readout.height} shaded height map`}
              onPointerDown={onShadePointerDown}
              onPointerMove={onShadePointerMove}
              onPointerUp={onShadePointerUp}
              style={{ touchAction: "none" }}
            />
          ) : null}
        </div>
        {showShaded ? <p className="hmg-hint">{t.dragToRotate}</p> : null}
        <p className="hmg-manifest" data-tool-output="manifest"><code>{JSON.stringify({ seed: readout.seed, width: readout.width, height: readout.height, bitDepth: readout.bitDepth, min: Number(readout.min.toFixed(3)), max: Number(readout.max.toFixed(3)) })}</code></p>
        <div className="hmg-readout">
          <span>seed: {readout.seed}</span>
          <span>{readout.width}×{readout.height}</span>
          <span>{t.bitDepthLabel}: {readout.bitDepth}</span>
          <span>{t.minLabel}: {readout.min.toFixed(3)}</span>
          <span>{t.maxLabel}: {readout.max.toFixed(3)}</span>
          <span className="hmg-verified">✓ {t.verificationOk}</span>
        </div>
        <p className="hmg-status" role="status">{t.terrainDone}</p>
        <button type="button" className="ss-primary hmg-download" onClick={download} aria-busy={downloading || undefined}>
          {downloading ? t.downloadWaiting : t.downloadPng}
        </button>
      </div>
    );
  }, [state, readout, showShaded, downloading, onShadePointerDown, onShadePointerMove, onShadePointerUp, download, t]);

  return (
    <div className="capability" data-capability="terrain-studio" data-operation="generate" data-state={state}>
    <ToolFrame
      id="terrain-studio"
      label={t.terrainGenerate}
      state={state}
      error={error ?? undefined}
      input={
        <div className="hmg-inputs">
          <Field label={t.terrainSeedLabel} htmlFor="hmg-seed">
            <input
              id="hmg-seed"
              data-tool-input="seed"
              type="text"
              value={seed}
              placeholder="basalt-ridge"
              onChange={(e) => { invalidate(); setSeed(e.target.value); }}
              onKeyDown={(e) => {
                if (e.key === "Enter") generate();
              }}
            />
            <p className="hmg-field-hint">{t.terrainSeedHint}</p>
          </Field>
          <div className="hmg-sample-row">
            <button type="button" className="ss-secondary" data-shipsite-sample="terrain" onClick={trySample}>
              {t.terrainSample}
            </button>
          </div>
          <details className="hmg-options">
            <summary>{t.terrainMoreOptions}</summary>
            <Fields columns={2}>
              <Field label={t.terrainScaleLabel} htmlFor="hmg-scale" value={<output htmlFor="hmg-scale">{scale}</output>}>
                <input id="hmg-scale" data-tool-input="scale" type="range" min={8} max={160} step={1} value={scale} onChange={(e) => { invalidate(); setScale(Number(e.target.value)); }} />
              </Field>
              <Field label={t.terrainOctavesLabel} htmlFor="hmg-oct" value={<output htmlFor="hmg-oct">{octaves}</output>}>
                <input id="hmg-oct" data-tool-input="octaves" type="range" min={1} max={9} step={1} value={octaves} onChange={(e) => { invalidate(); setOctaves(Number(e.target.value)); }} />
              </Field>
              <Field label={t.terrainRoughnessLabel} htmlFor="hmg-rough" value={<output htmlFor="hmg-rough">{roughness.toFixed(2)}</output>}>
                <input id="hmg-rough" data-tool-input="roughness" type="range" min={0.1} max={1} step={0.05} value={roughness} onChange={(e) => { invalidate(); setRoughness(Number(e.target.value)); }} />
              </Field>
              <Field label={t.depthLabel} htmlFor="hmg-depth">
                <select id="hmg-depth" data-tool-input="depth" value={`${depth}-bit`} onChange={(e) => { invalidate(); setDepth(e.target.value === "16-bit" ? 16 : 8); }}>
                  <option value="8-bit">{t.depth8}</option>
                  <option value="16-bit">{t.depth16}</option>
                </select>
              </Field>
              <Field label={t.terrainWidthLabel} htmlFor="hmg-w">
                <input id="hmg-w" data-tool-input="width" type="number" min={16} max={2048} value={width} onChange={(e) => { invalidate(); setWidth(Number(e.target.value)); }} />
              </Field>
              <Field label={t.terrainHeightLabel} htmlFor="hmg-h">
                <input id="hmg-h" data-tool-input="height" type="number" min={16} max={2048} value={height} onChange={(e) => { invalidate(); setHeight(Number(e.target.value)); }} />
              </Field>
            </Fields>
          </details>
          <div className="capability-actions">
            <PrimaryAction className="primary" data-jtbd-action="" aria-disabled={!ready} onClick={() => generate()} hint={ready ? undefined : t.terrainNotReady}>
              {state === "working" ? t.terrainGenerateWaiting : ready && readout ? t.terrainRegenerate : t.terrainGenerate}
            </PrimaryAction>
          </div>
        </div>
      }
      result={resultBody}
    />
    </div>
  );
}
