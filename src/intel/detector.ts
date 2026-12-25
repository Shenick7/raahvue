import type { Detection, HazardKind } from "./types";
import { skipHeavyObjectModel } from "./device";

const KEEP: Record<string, { kind: HazardKind; label: string }> = {
  person: { kind: "person", label: "PEDESTRIAN" },
  bicycle: { kind: "bike", label: "BICYCLE" },
  car: { kind: "vehicle", label: "VEHICLE" },
  motorcycle: { kind: "bike", label: "MOTORCYCLE" },
  bus: { kind: "vehicle", label: "BUS" },
  truck: { kind: "vehicle", label: "TRUCK" },
  bird: { kind: "animal", label: "ANIMAL" },
  cat: { kind: "animal", label: "ANIMAL" },
  dog: { kind: "animal", label: "ANIMAL" },
  horse: { kind: "animal", label: "ANIMAL" },
  sheep: { kind: "animal", label: "ANIMAL" },
  cow: { kind: "animal", label: "ANIMAL" },
};

type Box = { bbox: [number,number,number,number]; class: string; score: number };
type Reply = { ready?: boolean; failed?: boolean; boxes?: Box[] };

export class MlDetector {
  status: "cv" | "loading" | "ml" | "offline" = "cv";
  private worker: Worker | null = null;
  private timer = 0;
  private canvas = document.createElement("canvas");
  private pending: ((d: Detection[]) => void) | null = null;

  stop(offline = false): void {
    clearTimeout(this.timer);
    this.worker?.terminate();
    this.worker = null;
    this.status = offline ? "offline" : "cv";
    this.pending?.([]);
    this.pending = null;
  }

  start(): void {
    if (this.worker) return;
    if (skipHeavyObjectModel()) {
      this.status = "cv";
      return;
    }
    if (!navigator.onLine) return this.stop(true);
    try {
      this.status = "loading";
      const worker = new Worker(new URL("./detect.worker.ts", import.meta.url), { type: "module" });
      this.worker = worker;
      // First load downloads TF.js and the model (several MB). Slow mobile
      // data can need far more than 9 s; giving up early left Hazard offline.
      this.timer = window.setTimeout(() => this.stop(true), 45000);
      worker.onerror = (e) => {
        e.preventDefault();
        if (this.worker === worker) this.stop(true);
      };
      worker.onmessage = ({data}: MessageEvent<Reply>) => {
        if (this.worker !== worker) return;
        clearTimeout(this.timer);
        if (data.failed) return this.stop(true);
        if (data.ready) {
          this.status = "ml";
          return;
        }
        const {width, height} = this.canvas;
        const results: Detection[] = [];
        for (const box of data.boxes ?? []) {
          const item = KEEP[box.class];
          if (!item || box.score < 0.65) continue;
          const [x,y,w,h] = box.bbox;
          results.push({...item, x:x/width, y:y/height, w:w/width, h:h/height, score:box.score, source:"ml"});
        }
        this.pending?.(results);
        this.pending = null;
      };
    } catch {
      this.stop(true);
    }
  }

  async detect(source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement): Promise<Detection[]> {
    if (this.status !== "ml" || this.pending || !this.worker) return [];
    const w = source instanceof HTMLVideoElement
      ? source.videoWidth
      : source instanceof HTMLImageElement
        ? source.naturalWidth
        : source.width;
    const h = source instanceof HTMLVideoElement
      ? source.videoHeight
      : source instanceof HTMLImageElement
        ? source.naturalHeight
        : source.height;
    if (!w || !h) return [];
    const scale = Math.min(1, 288 / Math.max(w,h));
    const dw = Math.max(1, Math.round(w*scale));
    const dh = Math.max(1, Math.round(h*scale));
    if (this.canvas.width !== dw) this.canvas.width = dw;
    if (this.canvas.height !== dh) this.canvas.height = dh;
    const ctx = this.canvas.getContext("2d", {alpha:false, willReadFrequently:true});
    if (!ctx) return [];
    ctx.drawImage(source, 0, 0, dw, dh);
    const frame = ctx.getImageData(0, 0, dw, dh);
    return new Promise(resolve => {
      this.pending = resolve;
      this.timer = window.setTimeout(() => this.stop(true), 5000);
      try {
        this.worker!.postMessage(frame, [frame.data.buffer]);
      } catch {
        this.stop(true);
      }
    });
  }
}
