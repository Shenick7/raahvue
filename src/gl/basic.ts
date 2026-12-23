import { contrastWindow } from "./contrast";
import type { SceneStats, TuneParams } from "../types";
import { emptyStats, sourceSize, type FramePipeline, type PipelineMetrics } from "./pipeline";

const STATS_W = 96;
const STATS_H = 54;

/**
 * 2D-canvas fallback for phones and browsers without WebGL (or whose GPU driver
 * rejects the shaders). It draws the picture with a simple contrast lift so the
 * cockpit, hazard tracking, voice and dashcam still work instead of a blank app.
 */
export class BasicPipeline implements FramePipeline {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private statsCtx: CanvasRenderingContext2D | null;
  private stats: SceneStats = emptyStats();
  private frameNo = 0;
  private W = 0;
  private H = 0;
  private lut = new Uint8ClampedArray(256);

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("This browser cannot draw the camera picture.");
    this.ctx = ctx;
    const sc = document.createElement("canvas");
    sc.width = STATS_W;
    sc.height = STATS_H;
    this.statsCtx = sc.getContext("2d", { willReadFrequently: true });

  }

  metrics(): PipelineMetrics {
    return { width: this.W, height: this.H, version: 0 };
  }

  getStats(): SceneStats {
    return this.stats;
  }

  resetTemporal(): void {
    this.frameNo = 0;
  }

  render(source: TexImageSource, params: TuneParams, compare: boolean, split: number, off: boolean): boolean {
    const size = sourceSize(source);
    if (!size) return false;
    const mobile = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
    const maxDim = (mobile ? 720 : 960) * params.scale;
    const s = Math.min(1, maxDim / Math.max(size[0], size[1]));
    const w = Math.max(8, Math.round(size[0] * s));
    const h = Math.max(8, Math.round(size[1] * s));
    if (w !== this.W || h !== this.H) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.W = w;
      this.H = h;
    }
    const img = source as CanvasImageSource;
    const ctx = this.ctx;

    ctx.drawImage(img, 0, 0, w, h);
    if (this.frameNo % 6 === 0) this.readStats(img);
    this.frameNo++;
    if (off) return true;
    const [center, stretch] = contrastWindow(this.stats.hist);
    const strength = params.dehaze;
    const gain = 1 + (stretch - 1) * strength + params.contrast * 0.52;
    const pivot = center + (0.38 - center) * Math.min(1, stretch - 1) * strength;
    for (let i = 0; i < 256; i++) {
      const x = i / 255;
      const y = (x - center) * gain + pivot;
      const lift = params.shadow * 0.52 * x * (1 - x) ** 2;
      const glare = params.glare * 0.16 * x ** 3;
      this.lut[i] = 255 * (0.32 * (x + lift - glare) + 0.68 * clamp(y + lift - glare, 0, 1));
    }
    const left = compare ? Math.min(w - 1, Math.round(w * split)) : 0;
    const image = ctx.getImageData(left, 0, w - left, h);
    const pixels = image.data;
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = this.lut[pixels[i]];
      pixels[i + 1] = this.lut[pixels[i + 1]] * (1 - 0.16 * params.warmth);
      pixels[i + 2] = this.lut[pixels[i + 2]] * (1 - 0.55 * params.warmth);
    }
    ctx.putImageData(image, left, 0);
    if (compare) {
      ctx.fillStyle = "rgba(255,255,255,0.9)";
      ctx.fillRect(Math.round(w * split) - 1, 0, 2, h);
    }
    return true;
  }

  private readStats(img: CanvasImageSource): void {
    const sc = this.statsCtx;
    if (!sc) return;
    sc.drawImage(img, 0, 0, STATS_W, STATS_H);
    const px = sc.getImageData(0, 0, STATS_W, STATS_H).data;
    // Road-band stats only (y 20-55%, x 10-90%), matching the WebGL
    // pipeline: dashboard/sky dilution hid night fog from Auto.
    const hist = new Uint32Array(64);
    let lumaSum = 0;
    let darkSum = 0;
    let hi = 0;
    const lumas = new Float32Array(STATS_W * STATS_H);
    let n = 0;
    for (let i = 0; i < STATS_W * STATS_H; i++) {
      const row = Math.floor(i / STATS_W) / STATS_H;
      const col = (i % STATS_W) / STATS_W;
      if (row < 0.2 || row > 0.55 || col < 0.1 || col > 0.9) continue;
      const r = px[i * 4] / 255;
      const g = px[i * 4 + 1] / 255;
      const b = px[i * 4 + 2] / 255;
      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      lumas[n++] = y;
      lumaSum += y;
      darkSum += Math.min(r, g, b);
      if (y > 0.86) hi++;
      hist[Math.min(63, Math.floor(y * 64))]++;
    }
    const luma = lumaSum / n;
    const dark = darkSum / n;
    let contrast = 0;
    for (let i = 0; i < n; i++) contrast += Math.abs(lumas[i] - luma);
    contrast /= n;
    const hazeEst = clamp(dark * 1.15 + (1 - clamp(contrast * 4.2, 0, 1)) * 0.45, 0, 1);
    const a = this.frameNo === 0 ? 1 : 0.12;
    const prev = this.stats;
    const haze = prev.haze + (hazeEst - prev.haze) * a;
    const lumaS = prev.luma + (luma - prev.luma) * a;
    const highlight = clamp(prev.highlight + ((hi / n) * 3.2 - prev.highlight) * a, 0, 1);
    this.stats = {
      ...prev,
      haze,
      luma: lumaS,
      highlight,
      hist,
    };
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
