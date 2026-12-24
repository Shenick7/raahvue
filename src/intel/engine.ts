import type { SceneStats } from "../types";
import { detectHazardsCv, FrameSampler } from "./cv";
import { MlDetector } from "./detector";
import { HazardTracker } from "./tracker";
import type { AiStatus, CopilotSnapshot, Track } from "./types";
import { readVisibility } from "./visibility";

export class CopilotEngine {
  private sampler = new FrameSampler();
  private ml = new MlDetector();
  private tracker = new HazardTracker();
  private mlBusy = false;
  private lastMl = 0;
  private mlDets: import("./types").Detection[] = [];
  hazardsOn = true;

  private generation = 0;

  reset(): void {
    this.generation++;
    this.tracker = new HazardTracker();
    this.mlDets = [];
  }

  startMl(): void {
    this.ml.start();
  }

  retryMlIfOffline(): void {
    if (this.ml.status === "offline") this.ml.start();
  }

  get aiStatus(): AiStatus {
    return this.ml.status;
  }

  analyze(
    dehazed: HTMLCanvasElement,
    stats: SceneStats,
    wetHint: boolean,
    now: number,
    meteoVisibilityM: number | null = null,
  ): { tracks: Track[]; visibility: ReturnType<typeof readVisibility> } {
    const visibility = readVisibility(stats, wetHint, meteoVisibilityM);
    if (!this.hazardsOn) return { tracks: [], visibility };
    const img = this.sampler.sample(dehazed);
    const cv = img ? detectHazardsCv(img).filter(d => d.kind === "taillight" || d.kind === "headlight") : [];
    if (this.ml.status === "ml" && !this.mlBusy && now - this.lastMl > 480) {
      const generation = this.generation;
      this.mlBusy = true;
      this.lastMl = now;
      void this.ml
        .detect(dehazed)
        .then((dets) => {
          if (generation === this.generation) this.mlDets = dets;
        })
        .catch(() => {
          this.mlDets = [];
        })
        .finally(() => {
          this.mlBusy = false;
        });
    }
    const merged = mergeDetections(cv, this.mlDets);
    const tracks = this.tracker.update(merged);
    return { tracks, visibility };
  }
}

function mergeDetections(cv: import("./types").Detection[], ml: import("./types").Detection[]): import("./types").Detection[] {
  const out = [...ml];
  for (const c of cv) {
    const overlap = ml.some((m) => iou(m, c) > 0.25 && related(m.kind, c.kind));
    if (!overlap) out.push(c);
  }
  return out;
}

function related(a: string, b: string): boolean {
  if (a === b) return true;
  const veh = new Set(["vehicle", "taillight", "headlight", "bike"]);
  return veh.has(a) && veh.has(b);
}

function iou(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

export type { CopilotSnapshot };
