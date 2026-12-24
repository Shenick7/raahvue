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
  private air = { r: 0.78, g: 0.8, b: 0.82, a: 0.8 };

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
    const omega = clamp(params.omega, 0, 1);
    const A = Math.max(0.18, this.air.a);
    const left = compare ? Math.min(w - 1, Math.round(w * split)) : 0;
    // An integral luminance image gives constant-time local averages on
    // devices without fragment shaders. Include both halves in the average
    // so dragging Compare never changes the neighbourhood being filtered.
    const image = ctx.getImageData(0, 0, w, h);
    const pixels = image.data;
    const stride = w + 1;
    const radius = Math.max(6, Math.round(Math.min(w, h) * 0.043));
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
    const stretchAmt = Math.max(0, Math.min(1, (stretch - 1) / 1.6)) * omega;
    for (let y = 0; y < h; y++) {
      const top = Math.max(0, y - radius);
      const end = Math.min(h, y + radius + 1);
      for (let x = left; x < w; x++) {
        const i = 4 * (y * w + x);
        const r0 = pixels[i] / 255;
        const g0 = pixels[i + 1] / 255;
        const b0 = pixels[i + 2] / 255;
        const Y = 0.299 * r0 + 0.587 * g0 + 0.114 * b0;
        const a = Math.max(0, x - radius);
        const b = Math.min(w, x + radius + 1);
        const box = sum[end * stride + b] - sum[top * stride + b]
          - sum[end * stride + a] + sum[top * stride + a];
        const mean = box / ((b - a) * (end - top) * 255);
        const dark = Math.min(r0, g0, b0);
        const lamp = smoothstep(0.70, 0.94, Y) * smoothstep(0.015, 0.09, Y - mean);
        const tMin = mix(0.16, 0.52, lamp);
        let t = clamp(1 - omega * dark / A, tMin, 1);
        t = mix(t, 1, lamp * 0.78);
        const J = mix(Y, (Y - A) / Math.max(t, 0.16) + A, omega);
        const mJ = mix(mean, (mean - A) / Math.max(t, 0.16) + A, omega);
        const detail = Math.abs(Y - mean);
        const sky = 1 - smoothstep(0.008, 0.034, detail);
        const gCap = mix(1, Math.max(params.cgain, 1), (1 - 0.96 * sky));
        const inv = 0.075 / (detail / Math.max(t, 0.16) + 0.004);
        const g = mix(1, clamp(inv, 1, gCap), (1 - sky) * (0.18 + 0.82 * omega));
        const flatAmt = params.flat * (1 - 0.70 * sky) * (1 - lamp) * (0.18 + 0.82 * omega)
          * smoothstep(0.30, 0.58, mJ);
        let Yo = mix(mJ, Math.min(mJ, 0.42), flatAmt) + (J - mJ) * g;
        Yo = mix(Yo, mJ, sky * omega * (1 - lamp) * 0.55);
        Yo = mix(Yo, Math.max(Yo, Y), lamp);
        Yo += params.shadow * 0.52 * Yo * (1 - Yo) * (1 - Yo);
        Yo -= params.glare * 0.12 * Yo * Yo * Yo;
        if (params.focus > 0) {
          const d = Y - mean;
          const amount = Math.min(1, Math.abs(d) / 0.047) * Math.min(1, mean / 0.176);
          const boost = amount * d * (0.85 + omega) / (1 + Math.abs(d) / 0.075);
          const veil = clamp((mean - 0.22) / 0.57, 0, 1) * Y * (1 - Y);
          Yo = mix(Yo, Yo + boost - 0.5 * omega * veil, 0.72 * params.focus);
        }
        const sx = (Yo - center) * stretch;
        const stretched = 0.40 + sx / Math.sqrt(1 + 4.5 * sx * sx);
        Yo = mix(Yo, stretched, stretchAmt * 0.72 * (1 - lamp));
        Yo = clamp(Yo * Math.max(params.expo, 0.5), 0, 1.25);
        Yo = Math.pow(clamp(Yo, 0, 1), clamp(params.gam, 0.45, 1.6));
        Yo = mix(Yo, Math.max(Yo, Y), lamp);
        const sat = (Math.max(r0, g0, b0) - Math.min(r0, g0, b0)) / Math.max(Y, 0.04);
        const scale = Yo / Math.max(Y, 0.02);
        let kr = r0 * scale;
        let kg = g0 * scale;
        let kb = b0 * scale;
        const chromaMix = (0.22 + 0.50 * omega) * (1 - params.mono) * (1 - 0.82 * sat) * (1 - lamp) * (1 - 0.55 * sky);
        if (chromaMix > 0.001) {
          const jr = clamp((r0 - this.air.r) / Math.max(t, 0.16) + this.air.r, 0, 1.6);
          const jg = clamp((g0 - this.air.g) / Math.max(t, 0.16) + this.air.g, 0, 1.6);
          const jb = clamp((b0 - this.air.b) / Math.max(t, 0.16) + this.air.b, 0, 1.6);
          const yj = Math.max(0.299 * jr + 0.587 * jg + 0.114 * jb, 0.02);
          kr = mix(kr, jr * (Yo / yj), chromaMix);
          kg = mix(kg, jg * (Yo / yj), chromaMix);
          kb = mix(kb, jb * (Yo / yj), chromaMix);
        }
        const peak = Math.max(kr, kg, kb);
        if (peak > 1) {
          kr /= peak;
          kg /= peak;
          kb /= peak;
        }
        kr = Math.max(kr, 0);
        kg = Math.max(kg, 0);
        kb = Math.max(kb, 0);
        const recoveredY = 0.299 * kr + 0.587 * kg + 0.114 * kb;
        const floorRGB = Math.min(r0, g0, b0);
        const peakRGB = Math.max(r0, g0, b0);
        const delta = clamp(recoveredY - Y, -floorRGB, 1 - peakRGB);
        kr = mix(kr, r0 + delta, lamp);
        kg = mix(kg, g0 + delta, lamp);
        kb = mix(kb, b0 + delta, lamp);
        if (Math.max(kr, kg, kb) <= 0.004 && peakRGB > 0.02) {
          kr = Math.max(kr, r0 * 0.35);
          kg = Math.max(kg, g0 * 0.35);
          kb = Math.max(kb, b0 * 0.35);
        }
        const luma = 0.299 * kr + 0.587 * kg + 0.114 * kb;
        kr = mix(kr, luma, params.mono);
        kg = mix(kg, luma, params.mono);
        kb = mix(kb, luma, params.mono);
        const s = clamp(mixStrength, 0, 1);
        const outR = clamp(kr, 0, 1);
        const outG = clamp(kg, 0, 1) * (1 - 0.16 * params.warmth);
        const outB = clamp(kb, 0, 1) * (1 - 0.55 * params.warmth);
        pixels[i] = (r0 + (outR - r0) * s) * 255;
        pixels[i + 1] = (g0 + (outG - g0) * s) * 255;
        pixels[i + 2] = (b0 + (outB - b0) * s) * 255;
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
    const pixIdx = new Int32Array(STATS_W * STATS_H);
    let n = 0;
    for (let i = 0; i < STATS_W * STATS_H; i++) {
      const row = Math.floor(i / STATS_W) / STATS_H;
      const col = (i % STATS_W) / STATS_W;
      if (row < 0.2 || row > 0.55 || col < 0.1 || col > 0.9) continue;
      const r = px[i * 4] / 255;
      const g = px[i * 4 + 1] / 255;
      const b = px[i * 4 + 2] / 255;
      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      lumas[n] = y;
      pixIdx[n] = i;
      n++;
      lumaSum += y;
      darkSum += Math.min(r, g, b);
      if (y > 0.86) hi++;
      hist[Math.min(63, Math.floor(y * 64))]++;
    }
    const luma = lumaSum / Math.max(1, n);
    const dark = darkSum / Math.max(1, n);
    let contrast = 0;
    for (let i = 0; i < n; i++) contrast += Math.abs(lumas[i] - luma);
    contrast /= Math.max(1, n);
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => lumas[b] - lumas[a]);
    const top = Math.max(8, Math.floor(n * 0.02));
    let ar = 0, ag = 0, ab = 0, count = 0;
    for (let k = 0; k < top; k++) {
      const i = order[k];
      const p = pixIdx[i] * 4;
      ar += px[p] / 255;
      ag += px[p + 1] / 255;
      ab += px[p + 2] / 255;
      count++;
    }
    if (count > 0) {
      const aMix = this.frameNo === 0 ? 1 : 0.14;
      this.air.r = mix(this.air.r, clamp(ar / count, 0.2, 1), aMix);
      this.air.g = mix(this.air.g, clamp(ag / count, 0.2, 1), aMix);
      this.air.b = mix(this.air.b, clamp(ab / count, 0.2, 1), aMix);
      this.air.a = mix(this.air.a, Math.max(0.22, 0.299 * this.air.r + 0.587 * this.air.g + 0.114 * this.air.b), aMix);
    }
    const hazeEst = clamp(dark * 1.15 + (1 - clamp(contrast * 4.2, 0, 1)) * 0.45, 0, 1);
    const a = this.frameNo === 0 ? 1 : 0.12;
    const prev = this.stats;
    const haze = prev.haze + (hazeEst - prev.haze) * a;
    const lumaS = prev.luma + (luma - prev.luma) * a;
    const highlight = clamp(prev.highlight + ((hi / Math.max(1, n)) * 3.2 - prev.highlight) * a, 0, 1);
    this.stats = {
      ...prev,
      airR: this.air.r,
      airG: this.air.g,
      airB: this.air.b,
      airA: this.air.a,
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

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}
