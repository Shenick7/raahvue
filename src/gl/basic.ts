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
  private integral = new Uint32Array(0);
  private window: [number, number] = [0.5, 1];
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

  render(source: TexImageSource, params: TuneParams, compare: boolean, split: number, off: boolean, mixStrength = 1): boolean {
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
    if (this.frameNo % 6 === 0) {
      this.readStats(img);
      const next = contrastWindow(this.stats.hist);
      const response = this.frameNo === 0 ? 1 : 0.25;
      this.window[0] += response * (next[0] - this.window[0]);
      this.window[1] += response * (next[1] - this.window[1]);
    }
    this.frameNo++;
    if (off) return true;
    const [center, stretch] = this.window;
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
    // An integral luminance image gives constant-time local averages on
    // devices without fragment shaders. Include both halves in the average
    // so dragging Compare never changes the neighbourhood being filtered.
    const image = ctx.getImageData(0, 0, w, h);
    const pixels = image.data;
    const stride = w + 1;
    const radius = Math.max(6, Math.round(Math.min(w, h) * 0.043));
    const focus = params.focus;
    if (focus > 0) {
      if (this.integral.length !== stride * (h + 1)) this.integral = new Uint32Array(stride * (h + 1));
      const sum = this.integral;
      sum.fill(0, 0, stride);
      for (let y = 0; y < h; y++) {
        let running = 0;
        const row = (y + 1) * stride;
        sum[row] = 0;
        for (let x = 0; x < w; x++) {
          const i = 4 * (y * w + x);
          running += (77 * pixels[i] + 150 * pixels[i + 1] + 29 * pixels[i + 2]) >>> 8;
          sum[row + x + 1] = running + sum[row - stride + x + 1];
        }
      }
    }
    const sum = this.integral;
    for (let y = 0; y < h; y++) {
      const top = Math.max(0, y - radius);
      const end = Math.min(h, y + radius + 1);
      for (let x = left; x < w; x++) {
        const i = 4 * (y * w + x);
        const luma = (77 * pixels[i] + 150 * pixels[i + 1] + 29 * pixels[i + 2]) >>> 8;
        let delta = this.lut[luma] - luma;
        if (focus > 0) {
          const a = Math.max(0, x - radius);
          const b = Math.min(w, x + radius + 1);
          const box = sum[end * stride + b] - sum[top * stride + b]
            - sum[end * stride + a] + sum[top * stride + a];
          const mean = box / ((b - a) * (end - top));
          const detail = luma - mean;
          const amount = Math.min(1, Math.abs(detail) / 12) * Math.min(1, mean / 45);
          const boost = amount * detail * (0.85 + strength) / (1 + Math.abs(detail) / 19);
          const veil = clamp((mean - 56) / 145, 0, 1) * luma * (1 - luma / 255);
          delta = delta * (1 - 0.66 * focus) + focus * (boost - 0.5 * strength * veil);
        }
        const origR = pixels[i];
        const origG = pixels[i + 1];
        const origB = pixels[i + 2];
        const low = Math.min(origR, origG, origB);
        const high = Math.max(origR, origG, origB);
        delta = clamp(delta, -low, 255 - high);
        const s = clamp(mixStrength, 0, 1);
        pixels[i] = origR + delta * s;
        pixels[i + 1] = (origG + delta) * (1 - 0.16 * params.warmth) * s + origG * (1 - s);
        pixels[i + 2] = (origB + delta) * (1 - 0.55 * params.warmth) * s + origB * (1 - s);
      }
    }
    ctx.putImageData(image, 0, 0, left, 0, w - left, h);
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
