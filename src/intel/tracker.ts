import type { Detection, Proximity, Track } from "./types";

interface Internal extends Track {
  age: number;
  prevH: number;
}

export class HazardTracker {
  private tracks: Internal[] = [];
  private nextId = 1;

  update(dets: Detection[]): Track[] {
    const used = new Set<number>();
    for (const tr of this.tracks) tr.age++;
    for (const det of dets) {
      let best = -1;
      let bestIou = 0.18;
      this.tracks.forEach((tr, i) => {
        if (used.has(i) || !sameFamily(tr.kind, det.kind)) return;
        const v = iou(tr, det);
        if (v > bestIou) {
          bestIou = v;
          best = i;
        }
      });
      if (best >= 0) {
        const tr = this.tracks[best];
        used.add(best);
        const a = 0.38;
        tr.prevH = tr.h;
        tr.x = mix(tr.x, det.x, a);
        tr.y = mix(tr.y, det.y, a);
        tr.w = mix(tr.w, det.w, a);
        tr.h = mix(tr.h, det.h, a);
        tr.score = det.source === "cv" ? 0 : det.score;
        tr.label = det.label;
        tr.source = det.source;
        tr.age = 0;
      } else {
        this.tracks.push({
          ...det,
          score: det.source === "cv" ? 0 : det.score,
          id: this.nextId++,
          proximity: "far",
          closing: false,
          alert: null,
          age: 0,
          prevH: det.h,
        });
      }
    }
    this.tracks = this.tracks.filter((t) => t.age < 8);
    for (const tr of this.tracks) {
      tr.proximity = proximityOf(tr);
      tr.closing = tr.h > tr.prevH * 1.045 && tr.proximity !== "far";
      tr.alert = alertFor(tr);
    }
    return this.tracks.map(({ age: _a, prevH: _p, ...rest }) => rest);
  }
}

function proximityOf(t: Detection): Proximity {
  const foot = t.y + t.h;
  if (foot > 0.78 || t.h > 0.28) return "close";
  if (foot > 0.58 || t.h > 0.16) return "mid";
  return "far";
}

function alertFor(t: Track): string | null {
  const side = t.x + t.w / 2 < 0.42 ? "LEFT" : t.x + t.w / 2 > 0.58 ? "RIGHT" : "AHEAD";
  // Every alert is qualified. CV heuristics only ever claim a pattern,
  // never a pedestrian, brake lights or high beams as fact.
  if (t.source === "cv") {
    if (t.kind === "person" && t.proximity !== "far") return `POSSIBLE FIGURE PATTERN ${side}`;
    if (t.kind === "taillight" && t.proximity !== "far") return "POSSIBLE LIGHT PATTERN AHEAD";
    if (t.kind === "headlight" && t.proximity !== "far") return "POSSIBLE BRIGHT LIGHT PATTERN AHEAD";
    if ((t.kind === "vehicle" || t.kind === "bike") && t.closing) return "POSSIBLE LIGHT PATTERN CLOSING";
    if (t.kind === "animal" && t.proximity !== "far") return `POSSIBLE FIGURE PATTERN ${side}`;
    return null;
  }
  if (t.kind === "person" && t.proximity !== "far") return `POSSIBLE PEDESTRIAN ${side}`;
  if (t.kind === "taillight" && t.proximity !== "far") return "POSSIBLE BRAKE LIGHTS AHEAD";
  if (t.kind === "headlight" && t.proximity !== "far") return "POSSIBLE ONCOMING GLARE";
  if ((t.kind === "vehicle" || t.kind === "bike") && t.closing) return "POSSIBLE VEHICLE CLOSING";
  if (t.kind === "animal" && t.proximity !== "far") return `POSSIBLE ANIMAL ${side}`;
  return null;
}

function sameFamily(a: string, b: string): boolean {
  if (a === b) return true;
  const veh = new Set(["vehicle", "taillight", "headlight", "bike"]);
  return veh.has(a) && veh.has(b);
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

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
