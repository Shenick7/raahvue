import type { Detection } from "./types";

const AW = 320;
const AH = 180;
const MAX_BOXES = 3;

interface Blob {
  x: number;
  y: number;
  w: number;
  h: number;
  n: number;
  cx: number;
  cy: number;
}

export class FrameSampler {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;

  constructor() {
    this.canvas = document.createElement("canvas");
    this.canvas.width = AW;
    this.canvas.height = AH;
    const ctx = this.canvas.getContext("2d", { willReadFrequently: true, alpha: false });
    if (!ctx) throw new Error("2D canvas unavailable");
    this.ctx = ctx;
  }

  sample(source: CanvasImageSource): ImageData | null {
    try {
      this.ctx.drawImage(source, 0, 0, AW, AH);
      return this.ctx.getImageData(0, 0, AW, AH);
    } catch {
      return null;
    }
  }
}

export function detectHazardsCv(img: ImageData, haze = 0.4): Detection[] {
  const mean = meanLuma(img);
  // Indoor rooms, desks, book covers, and well-lit interiors are not night
  // roads. Require a genuinely dark / low-light frame, or heavy haze that
  // still leaves the scene dim enough for lamp cues to stand out.
  const lowLight = mean < 0.34;
  const heavyHaze = haze >= 0.58 && mean < 0.50;
  if (!lowLight && !heavyHaze) return [];

  const red = blobs(img, (r, g, b) => r > 168 && r > g * 1.7 && r > b * 1.75 && r - Math.max(g, b) > 52)
    .filter((b) => compactLight(b) && localLampContrast(img, b, "red"));
  const white = blobs(img, (r, g, b) => {
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    return y > 232 && Math.abs(r - g) < 28 && Math.abs(g - b) < 32 && Math.min(r, g, b) > 210;
  }).filter((b) => compactLight(b) && localLampContrast(img, b, "white"));

  const out: Detection[] = [];
  pairLights(red, "taillight", "LIGHT CUE · BRAKE LIGHTS", out);
  pairLights(white, "headlight", "LIGHT CUE · HIGH BEAMS", out);
  return nms(out, MAX_BOXES);
}

function pairLights(list: Blob[], kind: Detection["kind"], label: string, out: Detection[]): void {
  const used = new Set<number>();
  const sorted = [...list].sort((a, b) => b.n - a.n);
  for (let i = 0; i < sorted.length; i++) {
    if (used.has(i)) continue;
    const a = sorted[i];
    let best = -1;
    let bestScore = 1e9;
    for (let j = i + 1; j < sorted.length; j++) {
      if (used.has(j)) continue;
      const b = sorted[j];
      const dy = Math.abs(a.cy - b.cy);
      const dx = Math.abs(a.cx - b.cx);
      // Vehicle lamps sit on a near-horizontal pair with a realistic span.
      if (dy > 6 || dx < 8 || dx > 48) continue;
      const sizeRatio = Math.max(a.n, b.n) / Math.max(1, Math.min(a.n, b.n));
      if (sizeRatio > 2.4) continue;
      const aspectA = a.w / Math.max(1, a.h);
      const aspectB = b.w / Math.max(1, b.h);
      if (aspectA > 2.4 || aspectB > 2.4) continue;
      const score = dy * 3 + Math.abs(a.n - b.n) * 0.05;
      if (score < bestScore) {
        bestScore = score;
        best = j;
      }
    }
    if (best < 0) continue;
    used.add(i);
    used.add(best);
    const b = sorted[best];
    const x0 = Math.min(a.x, b.x);
    const y0 = Math.min(a.y, b.y);
    const x1 = Math.max(a.x + a.w, b.x + b.w);
    const y1 = Math.max(a.y + a.h, b.y + b.h);
    const pairW = x1 - x0;
    const pairH = y1 - y0;
    if (pairW < 12 || pairW > 72 || pairH > 28) continue;
    if (kind === "headlight" && (y0 + y1) / 2 < AH * 0.38) continue;
    const padX = pairW * 0.28;
    const padY = pairH * 1.35;
    const conf = Math.min(0.96, 0.42 + (a.n + b.n) / 140 + (1 - Math.abs(a.cy - b.cy) / 8) * 0.2);
    out.push({
      x: clamp01((x0 - padX) / AW),
      y: clamp01((y0 - padY * 0.7) / AH),
      w: clamp01((pairW + padX * 2) / AW),
      h: clamp01((pairH + padY) / AH),
      label,
      score: conf,
      kind,
      source: "cv",
    });
  }
}

function blobs(img: ImageData, pred: (r: number, g: number, b: number) => boolean): Blob[] {
  const mask = new Uint8Array(AW * AH);
  const { data } = img;
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    if (pred(data[i], data[i + 1], data[i + 2])) mask[p] = 1;
  }
  return blobsFromMask(mask).filter((b) => b.n >= 4 && b.n < 120);
}

function blobsFromMask(mask: Uint8Array): Blob[] {
  const seen = new Uint8Array(AW * AH);
  const out: Blob[] = [];
  const stack: number[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || seen[i]) continue;
    let minX = AW, minY = AH, maxX = 0, maxY = 0, n = 0, sx = 0, sy = 0;
    stack.push(i);
    seen[i] = 1;
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % AW;
      const y = (p / AW) | 0;
      n++;
      sx += x;
      sy += y;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      const neigh = [p - 1, p + 1, p - AW, p + AW];
      for (const q of neigh) {
        if (q < 0 || q >= mask.length || seen[q] || !mask[q]) continue;
        const qx = q % AW;
        if (Math.abs(qx - x) > 1) continue;
        seen[q] = 1;
        stack.push(q);
      }
    }
    out.push({
      x: minX,
      y: minY,
      w: maxX - minX + 1,
      h: maxY - minY + 1,
      n,
      cx: sx / n,
      cy: sy / n,
    });
  }
  return out;
}

function localLampContrast(img: ImageData, blob: Blob, kind: "red" | "white"): boolean {
  const { data } = img;
  let inSum = 0;
  let inN = 0;
  let outSum = 0;
  let outN = 0;
  const pad = 5;
  const x0 = Math.max(0, blob.x - pad);
  const y0 = Math.max(0, blob.y - pad);
  const x1 = Math.min(AW - 1, blob.x + blob.w + pad);
  const y1 = Math.min(AH - 1, blob.y + blob.h + pad);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = (y * AW + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const inside = x >= blob.x && x < blob.x + blob.w && y >= blob.y && y < blob.y + blob.h;
      const v = kind === "red" ? r : 0.299 * r + 0.587 * g + 0.114 * b;
      if (inside) {
        inSum += v;
        inN++;
      } else {
        outSum += v;
        outN++;
      }
    }
  }
  if (!inN || !outN) return false;
  const inn = inSum / inN;
  const surround = outSum / outN;
  return inn - surround > (kind === "red" ? 48 : 56) && surround < (kind === "red" ? 110 : 120);
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function compactLight(b: Blob): boolean {
  if (b.n < 4 || b.n > 70) return false;
  if (b.w > 22 || b.h > 16) return false;
  const aspect = b.w / Math.max(1, b.h);
  return aspect > 0.4 && aspect < 2.4;
}

function meanLuma(img: ImageData): number {
  const { data } = img;
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) {
    sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }
  return sum / (AW * AH * 255);
}

function nms(dets: Detection[], limit: number): Detection[] {
  const sorted = [...dets].sort((a, b) => b.score - a.score || b.h - a.h);
  const kept: Detection[] = [];
  for (const d of sorted) {
    if (kept.some((k) => iou(k, d) > 0.22 || near(k, d))) continue;
    kept.push(d);
    if (kept.length >= limit) break;
  }
  return kept;
}

function near(a: Detection, b: Detection): boolean {
  const acx = a.x + a.w / 2;
  const acy = a.y + a.h / 2;
  const bcx = b.x + b.w / 2;
  const bcy = b.y + b.h / 2;
  return Math.hypot(acx - bcx, acy - bcy) < 0.12;
}

function iou(a: Detection, b: Detection): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}
