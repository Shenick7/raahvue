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
  private readonly filterOk: boolean;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser cannot draw the camera picture.");
    this.ctx = ctx;
    const sc = document.createElement("canvas");
    sc.width = STATS_W;
    sc.height = STATS_H;
    this.statsCtx = sc.getContext("2d", { willReadFrequently: true });
    this.filterOk = typeof ctx.filter === "string";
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
    const maxDim = mobile ? 960 : 1280;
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
    ctx.filter = "none";
    ctx.drawImage(img, 0, 0, w, h);
    if (this.frameNo % 6 === 0) this.readStats(img);
    this.frameNo++;
    if (off || !this.filterOk) return true;

    const haze = this.stats.haze;
    const contrast = 1 + Math.min(0.9, 0.25 + haze * 0.7 * params.cgain);
    const bright = 1 + Math.max(-0.1, (0.45 - this.stats.luma) * 0.6) * params.expo;
    const sat = 1 + haze * 0.35;
    ctx.save();
    if (compare) {
      ctx.beginPath();
      ctx.rect(Math.round(w * split), 0, w, h);
      ctx.clip();
    }
    ctx.filter = `contrast(${contrast.toFixed(2)}) brightness(${bright.toFixed(2)}) saturate(${sat.toFixed(2)})`;
    ctx.drawImage(img, 0, 0, w, h);
    ctx.restore();
    ctx.filter = "none";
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
    const n = STATS_W * STATS_H;
    const hist = new Uint32Array(64);
    let lumaSum = 0;
    let darkSum = 0;
    let hi = 0;
    const lumas = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const r = px[i * 4] / 255;
      const g = px[i * 4 + 1] / 255;
      const b = px[i * 4 + 2] / 255;
      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      lumas[i] = y;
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
      visibilityM: Math.round(35 + (780 - 35) * (1 - haze)),
      hist,
    };
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
