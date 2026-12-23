import type { Detection } from "./types";

const AW = 320;
const AH = 180;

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

export function detectHazardsCv(img: ImageData): Detection[] {
  const red = blobs(img, (r, g, b) => r > 150 && r > g * 1.45 && r > b * 1.5 && r - Math.max(g, b) > 36).filter(compactLight);
  const mean = meanLuma(img);
  const white =
    mean < 0.4
      ? blobs(img, (r, g, b) => {
          const y = 0.299 * r + 0.587 * g + 0.114 * b;
          return y > 220 && Math.abs(r - g) < 36 && Math.abs(g - b) < 42;
        }).filter(compactLight)
      : [];
  const figures = verticalFigures(img);
  const out: Detection[] = [];
  // Heuristic light/figure patterns only: never state a vehicle part or a
  // person as fact, and never attach an invented confidence score.
  pairLights(red, "taillight", "POSSIBLE LIGHT PATTERN — RED", out);
  pairLights(white, "headlight", "POSSIBLE LIGHT PATTERN — BRIGHT", out);
  for (const f of figures) {
    out.push({
      x: f.x / AW,
      y: f.y / AH,
      w: f.w / AW,
      h: f.h / AH,
      label: "POSSIBLE FIGURE PATTERN",
      score: 0, // uncalibrated heuristic: no confidence value
      kind: "person",
      source: "cv",
    });
  }
  return nms(out, 6);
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
      if (dy > 8 || dx < 5 || dx > 56) continue;
      const sizeRatio = Math.max(a.n, b.n) / Math.max(1, Math.min(a.n, b.n));
      if (sizeRatio > 3.2) continue;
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
    if (kind === "headlight" && (y0 + y1) / 2 < AH * 0.36) continue;
    const padX = (x1 - x0) * 0.35;
    const padY = (y1 - y0) * 1.6;
    out.push({
      x: clamp01((x0 - padX) / AW),
      y: clamp01((y0 - padY * 0.7) / AH),
      w: clamp01((x1 - x0 + padX * 2) / AW),
      h: clamp01((y1 - y0 + padY) / AH),
      label,
      score: 0, // uncalibrated heuristic: no confidence value
      kind,
      source: "cv",
    });
  }
}

function verticalFigures(img: ImageData): Blob[] {
  const { data } = img;
  const mask = new Uint8Array(AW * AH);
  for (let y = Math.floor(AH * 0.38); y < AH - 2; y++) {
    for (let x = 2; x < AW - 2; x++) {
      const i = (y * AW + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const vest = g > 150 && r > 130 && b < 110 && g > b + 40;
      if (vest) mask[y * AW + x] = 1;
    }
  }
  return blobsFromMask(mask).filter((b) => b.h >= 8 && b.h > b.w * 1.05 && b.w <= 28 && b.n >= 12);
}

function blobs(img: ImageData, pred: (r: number, g: number, b: number) => boolean): Blob[] {
  const mask = new Uint8Array(AW * AH);
  const { data } = img;
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    if (pred(data[i], data[i + 1], data[i + 2])) mask[p] = 1;
  }
  return blobsFromMask(mask).filter((b) => b.n >= 3 && b.n < 180);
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

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function compactLight(b: Blob): boolean {
  if (b.n < 3 || b.n > 90) return false;
  if (b.w > 28 || b.h > 22) return false;
  const aspect = b.w / Math.max(1, b.h);
  return aspect > 0.35 && aspect < 2.8;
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
  const sorted = [...dets].sort((a, b) => b.h - a.h);
  const kept: Detection[] = [];
  for (const d of sorted) {
    if (kept.some((k) => iou(k, d) > 0.35)) continue;
    kept.push(d);
    if (kept.length >= limit) break;
  }
  return kept;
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
