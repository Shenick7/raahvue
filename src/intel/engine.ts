import type { SceneStats, FrameSource } from "../types";
import { MlDetector } from "./detector";
import { HazardTracker } from "./tracker";
import type { AiStatus, CopilotSnapshot, Track } from "./types";
import { readVisibility } from "./visibility";

export class CopilotEngine {
  private ml = new MlDetector();
  private tracker = new HazardTracker();
  private mlBusy = false;
  private lastMl = -Infinity;
  private resultTime = -Infinity;
  private tracks: Track[] = [];
  private generation = 0;
  hazardsOn = false;

  reset(): void {
    this.generation++;
    this.tracker = new HazardTracker();
    this.tracks = [];
    this.lastMl = -Infinity;
    this.mlBusy = false;
    this.ml.stop();
  }

  startMl(): void {
    this.ml.start();
  }

  get aiStatus(): AiStatus {
    return this.ml.status;
  }

  analyze(
    source: FrameSource["element"],
    stats: SceneStats,
    wetHint: boolean,
    now: number,
    meteoVisibilityM: number | null = null,
  ): { tracks: Track[]; visibility: ReturnType<typeof readVisibility> } {
    const visibility = readVisibility(stats, wetHint, meteoVisibilityM);
    if (!this.hazardsOn || this.ml.status !== "ml") return {tracks: [], visibility};
    // Never turn coloured blobs into road alerts. Track each model result
    // once, using the original frame so Compare and filter strength cannot
    // create detections. Drop delayed results rather than queueing frames.
    if (!this.mlBusy && now - this.lastMl >= 850) {
      const generation = this.generation;
      this.mlBusy = true;
      this.lastMl = now;
      void this.ml.detect(source).then(dets => {
        if (generation !== this.generation) return;
        this.resultTime = now;
        this.tracks = performance.now() - now < 1200
          ? this.tracker.update(dets).sort((a, b) => (b.score || b.h) - (a.score || a.h)).slice(0, 3) : [];
      }).catch(() => {
        if (generation === this.generation) this.tracks = [];
      }).finally(() => {
        if (generation === this.generation) this.mlBusy = false;
      });
    }
    return { tracks: now - this.resultTime < 1200 ? this.tracks : [], visibility };
  }
}

export type { CopilotSnapshot };
