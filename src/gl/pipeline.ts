import { contrastWindow } from "./contrast";
import type { SceneStats, TuneParams } from "../types";
import {
  FS_ACC,
  FS_BLUR,
  FS_COPY,
  FS_DEV,
  FS_DOWN,
  FS_FINAL,
  VS_GL1,
  VS_GL2,
  fragmentSource,
} from "./shaders";

type GL = WebGLRenderingContext | WebGL2RenderingContext;

interface Program {
  pr: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

interface Target {
  t: WebGLTexture;
  f: WebGLFramebuffer;
  w: number;
  h: number;
}

export interface PipelineMetrics {
  width: number;
  height: number;
  /** 2 = WebGL2, 1 = WebGL1, 0 = basic 2D canvas fallback. */
  version: 0 | 1 | 2;
}

/** Shared surface of the WebGL pipeline and the 2D fallback. */
export interface FramePipeline {
  metrics(): PipelineMetrics;
  getStats(): SceneStats;
  resetTemporal(): void;
  render(source: TexImageSource, params: TuneParams, compare: boolean, split: number, off: boolean, strength?: number): boolean;
}

const STATS_W = 96;
const STATS_H = 54;

export class FogPipeline implements FramePipeline {
  readonly canvas: HTMLCanvasElement;
  readonly gl: GL;
  readonly version: 1 | 2;
  private programs: Record<string, Program> = {};
  private quad!: WebGLBuffer;
  private frameTex!: WebGLTexture;
  private lost = false;
  private buffers: Record<string, Target> | null = null;
  private W = 0;
  private H = 0;
  private SW = 0;
  private SH = 0;
  private WW = 0;
  private WH = 0;
  private resetAcc = true;
  private frameNo = 0;
  private window: [number, number] = [0.5, 1];
  private statsPix = new Uint8Array(STATS_W * STATS_H * 4);
  private stats: SceneStats = emptyStats();
  private air = { r: 0.78, g: 0.8, b: 0.82, a: 0.8 };
  private haze = 0.35;
  private luma = 0.4;
  private highlight = 0.1;
  private lastUploadKey = "";

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const opts: WebGLContextAttributes = {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    };
    const gl2 = canvas.getContext("webgl2", opts);
    const gl1 = gl2 ? null : canvas.getContext("webgl", opts) || canvas.getContext("experimental-webgl", opts);
    const gl = (gl2 || gl1) as GL | null;
    if (!gl) throw new Error("WebGL is not available on this device or browser.");
    this.gl = gl;
    this.version = gl2 ? 2 : 1;
    this.initGpu();
    // Phones drop the GPU context when the app is backgrounded or memory is short.
    // Keep the canvas alive and rebuild every GPU object when the context returns.
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.lost = true;
    });
    canvas.addEventListener("webglcontextrestored", () => {
      try {
        this.initGpu();
        this.lost = false;
      } catch (err) {
        console.error(err);
      }
    });
  }

  private initGpu(): void {
    const gl = this.gl;
    this.programs = {};
    this.buffers = null;
    this.W = 0;
    this.H = 0;
    this.resetTemporal();
    this.lastUploadKey = "";
    this.quad = must(gl.createBuffer(), "buffer");
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    this.programs.acc = this.program(FS_ACC);
    this.programs.down = this.program(FS_DOWN);
    this.programs.dev = this.program(FS_DEV);
    this.programs.blur = this.program(FS_BLUR);
    this.programs.copy = this.program(FS_COPY);
    this.programs.fin = this.program(FS_FINAL);
    this.frameTex = this.newTex(0, 0);
  }

  metrics(): PipelineMetrics {
    return { width: this.W, height: this.H, version: this.version };
  }

  getStats(): SceneStats {
    return this.stats;
  }

  resetTemporal(): void {
    this.frameNo = 0;
    this.stats = emptyStats();
    this.resetAcc = true;
  }

  render(
    source: TexImageSource,
    params: TuneParams,
    compare: boolean,
    split: number,
    off: boolean,
    strength = 1,
  ): boolean {
    if (this.lost || this.gl.isContextLost()) return false;
    const size = sourceSize(source);
    if (!size) return false;
    const scale = clamp(params.scale, 0.5, 1.25);
    const mobile = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
    const maxDim = Math.round((mobile ? 960 : 1280) * scale);
    const s = Math.min(1, maxDim / Math.max(size[0], size[1]));
    const w = Math.max(8, Math.round(size[0] * s));
    const h = Math.max(8, Math.round(size[1] * s));
    if (!this.buffers || w !== this.W || h !== this.H) this.alloc(w, h);
    const B = this.buffers;
    if (!B) return false;

    const gl = this.gl;
    const uploadKey = sourceUploadKey(source, size);
    if (uploadKey !== this.lastUploadKey) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.frameTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      this.lastUploadKey = uploadKey;
    }

    this.use(this.programs.acc);
    this.target(B.accB);
    this.bindTex(0, this.frameTex, this.programs.acc.u.uFrame);
    this.bindTex(1, B.accA.t, this.programs.acc.u.uPrev);
    gl.uniform1f(this.programs.acc.u.uK, this.resetAcc ? 1 : 1 - params.nr);
    this.draw();
    const swap = B.accA;
    B.accA = B.accB;
    B.accB = swap;
    this.resetAcc = false;

    this.use(this.programs.down);
    this.target(B.mean);
    this.bindTex(0, B.accA.t, this.programs.down.u.uSrc);
    gl.uniform2f(this.programs.down.u.uTs, 1 / this.W, 1 / this.H);
    this.draw();
    this.blur2(B.mean, B.meanT, 2);

    this.use(this.programs.copy);
    this.target(B.wide);
    this.bindTex(0, B.mean.t, this.programs.copy.u.uSrc);
    this.draw();
    this.blur2(B.wide, B.wideT, 3);

    this.use(this.programs.dev);
    this.target(B.dev);
    this.bindTex(0, B.accA.t, this.programs.dev.u.uSrc);
    this.bindTex(1, B.mean.t, this.programs.dev.u.uMean);
    gl.uniform2f(this.programs.dev.u.uTs, 1 / this.W, 1 / this.H);
    this.draw();
    this.blur2(B.dev, B.devT, 2);

    if (this.frameNo % 15 === 0) {
      this.use(this.programs.copy);
      this.target(B.stats);
      this.bindTex(0, B.accA.t, this.programs.copy.u.uSrc);
      this.draw();
      this.readStats();
      const next = contrastWindow(this.stats.hist);
      const response = this.frameNo === 0 ? 1 : 0.25;
      this.window = [mix(this.window[0], next[0], response), mix(this.window[1], next[1], response)];
    }
    this.frameNo++;

    const f = this.programs.fin;
    this.use(f);
    this.target(null);
    this.bindTex(0, B.accA.t, f.u.uAcc);
    this.bindTex(1, this.frameTex, f.u.uRaw);
    this.bindTex(2, B.mean.t, f.u.uMean);
    this.bindTex(3, B.dev.t, f.u.uDev);
    this.bindTex(4, B.wide.t, f.u.uWide);
    gl.uniform2f(f.u.uTs, 1 / this.W, 1 / this.H);
    gl.uniform2f(f.u.uWindow, ...this.window);
    gl.uniform3f(f.u.uAir, this.air.r, this.air.g, this.air.b);
    gl.uniform1f(f.u.uA, this.air.a);
    gl.uniform1f(f.u.p_focus, params.focus);
    gl.uniform1f(f.u.p_omega, params.omega);
    gl.uniform1f(f.u.p_cgain, params.cgain);
    gl.uniform1f(f.u.p_flat, params.flat);
    gl.uniform1f(f.u.p_dn, params.dn);
    gl.uniform1f(f.u.p_edge, params.edge);
    gl.uniform1f(f.u.p_mono, params.mono);
    gl.uniform1f(f.u.p_glare, params.glare);
    gl.uniform1f(f.u.p_shadow, params.shadow);
    gl.uniform1f(f.u.p_sharp, params.sharp);
    gl.uniform1f(f.u.p_warm, params.warmth);
    gl.uniform1f(f.u.p_beam, params.beam ?? 0);
    gl.uniform1f(f.u.uCompare, compare ? 1 : 0);
    gl.uniform1f(f.u.uSplit, split);
    gl.uniform1f(f.u.uLineW, this.lineW());
    gl.uniform1f(f.u.uOff, off ? 1 : 0);
    gl.uniform1f(f.u.uStr, clamp(strength, 0, 1));
    this.draw();

    return true;
  }

  private readStats(): void {
    const B = this.buffers;
    if (!B) return;
    const gl = this.gl;
    this.target(B.stats);
    gl.readPixels(0, 0, STATS_W, STATS_H, gl.RGBA, gl.UNSIGNED_BYTE, this.statsPix);
    // Road-band stats only (image y 22-72%, x 10-90%): full-frame stats
    // are diluted by dashboard/sky. Near-black cabin pixels (y < 0.08)
    // are dropped from the histogram when enough lit road remains.
    // readPixels rows run bottom-up, hence 28-78% here.
    const hist = new Uint32Array(64);
    let lumaSum = 0;
    let darkSum = 0;
    let hi = 0;
    const lumas = new Float32Array(STATS_W * STATS_H);
    const pixIdx = new Int32Array(STATS_W * STATS_H);
    let n = 0;
    const histLit = new Uint32Array(64);
    let litCount = 0;
    for (let i = 0; i < STATS_W * STATS_H; i++) {
      const row = Math.floor(i / STATS_W) / STATS_H;
      const col = (i % STATS_W) / STATS_W;
      if (row < 0.28 || row > 0.78 || col < 0.1 || col > 0.9) continue;
      const r = this.statsPix[i * 4] / 255;
      const g = this.statsPix[i * 4 + 1] / 255;
      const b = this.statsPix[i * 4 + 2] / 255;
      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      lumas[n] = y;
      pixIdx[n] = i;
      n++;
      lumaSum += y;
      darkSum += Math.min(r, g, b);
      if (y > 0.86) hi++;
      const bin = Math.min(63, Math.floor(y * 64));
      hist[bin]++;
      if (y >= 0.08) {
        histLit[bin]++;
        litCount++;
      }
    }
    if (litCount >= n * 0.25) {
      hist.set(histLit);
    }
    const luma = lumaSum / Math.max(1, n);
    const dark = darkSum / Math.max(1, n);
    let contrast = 0;
    for (let i = 0; i < n; i++) contrast += Math.abs(lumas[i] - luma);
    contrast /= Math.max(1, n);

    // Keep a small bright-pixel set instead of sorting the whole road band.
    // Full Array.sort every stats tick hitched phones during live preview.
    const top = Math.max(8, Math.floor(n * 0.02));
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
      const px = pixIdx[i] * 4;
      const r = this.statsPix[px] / 255;
      const g = this.statsPix[px + 1] / 255;
      const b = this.statsPix[px + 2] / 255;
      const mn = Math.min(r, g, b);
      if (mn < 0.18 && k > top * 0.4) continue;
      ar += r;
      ag += g;
      ab += b;
      count++;
    }
    if (count < 4) {
      ar = ag = ab = 0;
      for (let k = 0; k < topN; k++) {
        const i = topIdx[k];
        const px = pixIdx[i] * 4;
        ar += this.statsPix[px] / 255;
        ag += this.statsPix[px + 1] / 255;
        ab += this.statsPix[px + 2] / 255;
      }
      count = Math.max(1, topN);
    }
    const estR = clamp(ar / count, 0.2, 1);
    const estG = clamp(ag / count, 0.2, 1);
    const estB = clamp(ab / count, 0.2, 1);
    const estA = Math.max(0.22, 0.299 * estR + 0.587 * estG + 0.114 * estB);
    const hazeEst = clamp(dark * 1.15 + (1 - clamp(contrast * 4.2, 0, 1)) * 0.45 + (estA - 0.45) * 0.25, 0, 1);
    const hiRatio = hi / n;

    const a = this.frameNo === 0 ? 1 : 0.14;
    this.air.r = mix(this.air.r, estR, a);
    this.air.g = mix(this.air.g, estG, a);
    this.air.b = mix(this.air.b, estB, a);
    this.air.a = mix(this.air.a, estA, a);
    const smooth = this.frameNo === 0 ? 1 : 0.12;
    this.haze = mix(this.haze, hazeEst, smooth);
    this.luma = mix(this.luma, luma, smooth);
    this.highlight = mix(this.highlight, hiRatio * 3.2, smooth);

    this.stats = {
      airR: this.air.r,
      airG: this.air.g,
      airB: this.air.b,
      airA: this.air.a,
      haze: this.haze,
      luma: this.luma,
      highlight: clamp(this.highlight, 0, 1),
      hist,
    };
  }

  private alloc(w: number, h: number): void {
    if (this.buffers) {
      Object.values(this.buffers).forEach((t) => this.freeTarget(t));
    }
    this.W = w;
    this.H = h;
    this.SW = Math.max(1, Math.ceil(w / 8));
    this.SH = Math.max(1, Math.ceil(h / 8));
    this.WW = Math.max(1, Math.ceil(this.SW / 2));
    this.WH = Math.max(1, Math.ceil(this.SH / 2));
    this.buffers = {
      accA: this.newTarget(w, h),
      accB: this.newTarget(w, h),
      mean: this.newTarget(this.SW, this.SH),
      meanT: this.newTarget(this.SW, this.SH),
      wide: this.newTarget(this.WW, this.WH),
      wideT: this.newTarget(this.WW, this.WH),
      dev: this.newTarget(this.SW, this.SH),
      devT: this.newTarget(this.SW, this.SH),
      stats: this.newTarget(STATS_W, STATS_H),
    };
    this.canvas.width = w;
    this.canvas.height = h;
    this.resetAcc = true;
  }

  private program(fsBody: string): Program {
    const gl = this.gl;
    const vsSrc = this.version === 2 ? VS_GL2 : VS_GL1;
    const fsSrc = fragmentSource(fsBody, this.version);
    const pr = must(gl.createProgram(), "program");
    gl.attachShader(pr, this.compile(gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(pr, this.compile(gl.FRAGMENT_SHADER, fsSrc));
    gl.bindAttribLocation(pr, 0, "p");
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) {
      throw new Error("Program link: " + (gl.getProgramInfoLog(pr) || "unknown"));
    }
    const u: Record<string, WebGLUniformLocation | null> = {};
    const n = gl.getProgramParameter(pr, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(pr, i);
      if (info) u[info.name] = gl.getUniformLocation(pr, info.name);
    }
    return { pr, u };
  }

  private compile(type: number, src: string): WebGLShader {
    const gl = this.gl;
    const s = must(gl.createShader(type), "shader");
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      throw new Error("Shader: " + (gl.getShaderInfoLog(s) || "unknown"));
    }
    return s;
  }

  private newTex(w: number, h: number): WebGLTexture {
    const gl = this.gl;
    const t = must(gl.createTexture(), "texture");
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (w) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    return t;
  }

  private newTarget(w: number, h: number): Target {
    const gl = this.gl;
    const t = this.newTex(w, h);
    const f = must(gl.createFramebuffer(), "fbo");
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { t, f, w, h };
  }

  private freeTarget(r: Target): void {
    this.gl.deleteTexture(r.t);
    this.gl.deleteFramebuffer(r.f);
  }

  private use(p: Program): void {
    this.gl.useProgram(p.pr);
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.quad);
    this.gl.enableVertexAttribArray(0);
    this.gl.vertexAttribPointer(0, 2, this.gl.FLOAT, false, 0, 0);
  }

  private bindTex(unit: number, tex: WebGLTexture, loc: WebGLUniformLocation | null): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(loc, unit);
  }

  private target(r: Target | null): void {
    const gl = this.gl;
    if (r) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, r.f);
      gl.viewport(0, 0, r.w, r.h);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.W, this.H);
    }
  }

  private draw(): void {
    this.gl.drawArrays(this.gl.TRIANGLE_STRIP, 0, 4);
  }

  private blur2(a: Target, tmp: Target, passes: number): void {
    const p = this.programs.blur;
    this.use(p);
    for (let i = 0; i < passes; i++) {
      this.target(tmp);
      this.bindTex(0, a.t, p.u.uSrc);
      this.gl.uniform2f(p.u.uDir, 1 / a.w, 0);
      this.draw();
      this.target(a);
      this.bindTex(0, tmp.t, p.u.uSrc);
      this.gl.uniform2f(p.u.uDir, 0, 1 / a.h);
      this.draw();
    }
  }

  private lineW(): number {
    const r = this.canvas.getBoundingClientRect();
    const dispScale = Math.min((r.width || this.W) / this.W, (r.height || this.H) / this.H) || 1;
    return Math.max(1, 1.6 / dispScale) / this.W;
  }
}

function sourceUploadKey(source: TexImageSource, size: [number, number]): string {
  if (source instanceof HTMLVideoElement) {
    return `v:${source.currentTime}:${size[0]}x${size[1]}`;
  }
  if (source instanceof HTMLImageElement) {
    return `i:${source.src}:${size[0]}x${size[1]}`;
  }
  // Animated demo canvases redraw every tick, so always upload them.
  return `x:${size[0]}x${size[1]}:${performance.now()}`;
}

export function sourceSize(source: TexImageSource): [number, number] | null {
  if (source instanceof HTMLVideoElement) {
    if (source.readyState < 2 || !source.videoWidth) return null;
    return [source.videoWidth, source.videoHeight];
  }
  if (source instanceof HTMLImageElement) {
    if (!source.naturalWidth) return null;
    return [source.naturalWidth, source.naturalHeight];
  }
  if (source instanceof HTMLCanvasElement) {
    if (!source.width || !source.height) return null;
    return [source.width, source.height];
  }
  if (typeof ImageBitmap !== "undefined" && source instanceof ImageBitmap) {
    return [source.width, source.height];
  }
  return null;
}

export function emptyStats(): SceneStats {
  return {
    airR: 0.8,
    airG: 0.82,
    airB: 0.84,
    airA: 0.82,
    haze: 0.3,
    luma: 0.4,
    highlight: 0.1,
    hist: new Uint32Array(64),
  };
}

function must<T>(v: T | null, label: string): T {
  if (!v) throw new Error("Failed to create WebGL " + label);
  return v;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
