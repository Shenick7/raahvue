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
    if (this.frameNo % 15 === 0) {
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
        const rWide = radius * 3;
        const wTop = Math.max(0, y - rWide);
        const wEnd = Math.min(h, y + rWide + 1);
        const wA = Math.max(0, x - rWide);
        const wB = Math.min(w, x + rWide + 1);
        const wBox = sum[wEnd * stride + wB] - sum[wTop * stride + wB]
          - sum[wEnd * stride + wA] + sum[wTop * stride + wA];
        const wide = wBox / ((wB - wA) * (wEnd - wTop) * 255);
        const dark = Math.min(r0, g0, b0);
        const sat0 = (Math.max(r0, g0, b0) - dark) / Math.max(Y, 0.05);
        const detail = Math.abs(Y - mean);
        const sky = 1 - smoothstep(0.0025, 0.012, detail);
        const clearTex = smoothstep(0.045, 0.13, detail);
        const veilPresent = smoothstep(0.14, 0.34, Math.max(mean, wide));
        const fogConf = veilPresent * (0.28 + 0.72 * (1 - smoothstep(0.14, 0.36, sat0)));
        const lamp = smoothstep(0.76, 0.96, Y) * smoothstep(0.025, 0.11, Y - mean);
        const beamAmt = clamp(params.beam ?? 0, 0, 1);
        let Ywork = Y;
        if (beamAmt > 0.001) {
          // Cheap pre-denoise toward the local mean in flat dark regions so
          // later shadow lift does not amplify sensor grain.
          const flatDark = (1 - smoothstep(0.008, 0.030, detail)) * (1 - smoothstep(0.10, 0.32, Y));
          Ywork = mix(Y, mean, clamp(params.dn, 0, 1) * 0.42 * flatDark);
        }
        const localA = clamp(Math.max(A, Math.max(mean, wide) * 1.12 + 0.10), 0.42, 0.98);
        const effOmega = omega * (0.32 + 0.68 * fogConf);
        const tMin = mix(0.20, 0.58, lamp);
        let t = clamp(1 - effOmega * 0.94 * Math.min(wide, Math.max(mean * 0.85, dark)) / localA, tMin, 1);
        t = mix(t, 1, lamp * 0.80);
        const J = mix(Ywork, (Ywork - localA) / Math.max(t, 0.20) + localA, effOmega);
        const mJ = mix(mean, (mean - localA) / Math.max(t, 0.20) + localA, effOmega);
        const wJ = mix(wide, (wide - localA) / Math.max(t, 0.20) + localA, effOmega);
        const lit = smoothstep(0.028, 0.15, Math.max(mean, wide));
        const gCap = mix(1, Math.min(3.2, Math.max(params.cgain * 0.65, 1.25)), lit * (1 - 0.88 * sky) * (1 - 0.55 * clearTex));
        const inv = 0.088 / (detail / Math.max(t, 0.20) + 0.011);
        const g = mix(1, clamp(inv, 1, gCap), lit * (1 - 0.85 * sky) * (0.22 + 0.78 * omega));
        const flatAmt = clamp(params.flat, 0, 0.8) * fogConf * (1 - lamp) * effOmega
          * smoothstep(0.28, 0.56, J);
        const baseY = J - flatAmt * Math.max(0, J - 0.35);
        const dMed = J - mJ;
        const dBroad = mJ - wJ;
        const boostMed = dMed / (1 + 5.5 * Math.abs(dMed));
        const boostBroad = dBroad / (1 + 5.5 * Math.abs(dBroad));
        let Yo = baseY + boostMed * (g - 1) + boostBroad * (0.32 * omega * fogConf * (1 - 0.75 * sky));
        Yo = mix(Yo, baseY, sky * omega * (1 - lamp) * 0.48);
        Yo += fogConf * omega * (1 - sky) * 0.18 * (Yo - mJ) / (1 + 3.8 * Math.abs(Yo - mJ));
        Yo += params.shadow * 0.45 * clamp(Yo, 0, 1) * (1 - clamp(Yo, 0, 1)) * (1 - clamp(Yo, 0, 1));
        Yo -= params.glare * 0.14 * clamp(Yo, 0, 1) * clamp(Yo, 0, 1) * clamp(Yo, 0, 1);
        if (beamAmt > 0.001) {
          const redAmber = smoothstep(0.12, 0.32, r0 - b0) * smoothstep(0.18, 0.42, sat0);
          const whiteLed = (1 - smoothstep(0.38, 0.68, sat0)) * (1 - redAmber);
          const core = Math.max(lamp, smoothstep(0.78, 0.94, Y));
          const halo = whiteLed * smoothstep(0.26, 0.62, Y) * (1 - 0.50 * core);
          const over = Math.max(Yo - 0.30, 0);
          const rolled = 0.30 + over / (1 + 5.6 * beamAmt * halo * over);
          Yo = mix(Yo, rolled, beamAmt * halo);
          const bloom = Math.max(wide - mix(mean, wide, 0.35), 0);
          Yo -= beamAmt * 0.16 * halo * bloom * (1 - core);
          Yo = Math.max(Yo, Y * mix(0.56, 0.86, core));
          const roadBand = smoothstep(0.24, 0.60, y / Math.max(1, h - 1));
          const spec = whiteLed * roadBand * smoothstep(0.30, 0.64, Y) * smoothstep(0.014, 0.10, Y - mean);
          const specAmt = spec * (1 - 0.70 * (1 - sky)) * (1 - redAmber);
          const specOver = Math.max(Yo - mix(mean, wide, 0.42), 0);
          Yo -= beamAmt * 0.46 * specAmt * specOver / (1 + 2.8 * specOver);
          Yo = Math.max(Yo, Y * 0.58);
          const nearBeam = smoothstep(0.12, 0.38, Math.max(wide, mean));
          const darkPix = 1 - smoothstep(0.05, 0.24, Y);
          const grainSafe = 1 - smoothstep(0.010, 0.038, Math.abs(Y - mean));
          const liftMask = darkPix * nearBeam * (1 - 0.50 * lamp) * mix(1, 0.52, clearTex);
          Yo += beamAmt * 0.58 * liftMask * Math.max(0, 0.36 - Yo) * (0.32 + 0.68 * grainSafe);
          const laneLift = (1 - sky) * darkPix * nearBeam * (1 - 0.40 * clearTex);
          Yo += beamAmt * 0.10 * laneLift * Math.max(0, mean - Y + 0.04);
        }
        if (params.focus > 0) {
          const d = J - mJ;
          const amount = Math.min(1, Math.abs(d) / 0.045) * lit * (1 - 0.5 * clearTex);
          const boost = amount * d * (0.85 + omega) / (1 + Math.abs(d) / 0.075);
          Yo = mix(Yo, Yo + boost * (1 - 0.85 * sky), 0.65 * params.focus);
        }
        const fogStretch = smoothstep(0.28, 0.62, omega) * smoothstep(1.04, 1.35, stretch);
        const stretchGate = Math.max(smoothstep(0.24, 0.36, center), fogStretch) * (1 - lamp);
        const sx = (Yo - center) * Math.min(stretch, 2.2);
        const stretched = 0.42 + sx / Math.sqrt(1 + 4.5 * sx * sx);
        Yo = mix(Yo, stretched, stretchAmt * 0.38 * stretchGate);
        const floorRatio = mix(0.18, 0.52, clearTex);
        Yo = Math.max(Yo, Y * floorRatio);
        Yo = mix(Yo, Math.max(Yo, Y), lamp);
        Yo = clamp(Yo, 0, 1);
        const sat = (Math.max(r0, g0, b0) - Math.min(r0, g0, b0)) / Math.max(Y, 0.04);
        const scale = Yo / Math.max(Y, 0.02);
        let kr = r0 * scale;
        let kg = g0 * scale;
        let kb = b0 * scale;
        const chromaMix = (0.06 + 0.14 * omega) * (1 - params.mono) * (1 - 0.82 * sat) * (1 - lamp) * (1 - 0.55 * sky);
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
        if (beamAmt > 0.001) {
          const redAmber = smoothstep(0.10, 0.28, r0 - b0);
          const yk = 0.299 * kr + 0.587 * kg + 0.114 * kb;
          const keep = yk / Math.max(Y, 0.02);
          kr = mix(kr, r0 * keep, redAmber * beamAmt * 0.74);
          kg = mix(kg, g0 * keep, redAmber * beamAmt * 0.74);
          kb = mix(kb, b0 * keep, redAmber * beamAmt * 0.74);
          const peakKeep = Math.max(kr, kg, kb);
          if (peakKeep > 1) {
            kr /= peakKeep;
            kg /= peakKeep;
            kb /= peakKeep;
          }
        }
        const luma = 0.299 * kr + 0.587 * kg + 0.114 * kb;
        kr = mix(kr, luma, params.mono);
        kg = mix(kg, luma, params.mono);
        kb = mix(kb, luma, params.mono);
        // Amber lane-ridge glow (CPU match for the WebGL path): bright thin
        // structures above their local mean, road band only, never lamp cores.
        if (params.edge > 0.001) {
          const yFrac = y / Math.max(1, h - 1);
          const roadBand = smoothstep(0.22, 0.42, yFrac) * (1 - smoothstep(0.86, 0.98, yFrac));
          const ridge = smoothstep(0.012, 0.055, Y - mean) * (1 - sky) * lit * roadBand * (1 - lamp);
          const glow = ridge * clamp(params.edge, 0, 1) * 0.85;
          kr = mix(kr, 1.0, glow);
          kg = mix(kg, 0.82, glow);
          kb = mix(kb, 0.15, glow);
        }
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
    // Road-band stats only (y 22-72%, x 10-90%), matching the WebGL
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
      if (row < 0.22 || row > 0.72 || col < 0.1 || col > 0.9) continue;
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
    const top = Math.max(8, Math.floor(Math.max(1, n) * 0.02));
    const topIdx = new Int32Array(top);
    const topY = new Float32Array(top);
    let topN = 0;
    for (let i = 0; i < n; i++) {
      const y = lumas[i];
      if (topN < top) {
        let k = topN++;
        while (k > 0 && topY[k - 1] < y) {
          topY[k] = topY[k - 1];
          topIdx[k] = topIdx[k - 1];
          k--;
        }
        topY[k] = y;
        topIdx[k] = i;
      } else if (y > topY[top - 1]) {
        let k = top - 1;
        while (k > 0 && topY[k - 1] < y) {
          topY[k] = topY[k - 1];
          topIdx[k] = topIdx[k - 1];
          k--;
        }
        topY[k] = y;
        topIdx[k] = i;
      }
    }
    let ar = 0, ag = 0, ab = 0, count = 0;
    for (let k = 0; k < topN; k++) {
      const i = topIdx[k];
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
