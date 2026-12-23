import type { SceneStats } from "../types";
import type { ConditionId, VisibilityReading } from "./types";

export function readVisibility(stats: SceneStats, wetHint = false): VisibilityReading {
  const haze = stats.haze;
  const luma = stats.luma;
  const highlight = stats.highlight;
  let condition: ConditionId = "CLEAR";
  if (luma < 0.24 && haze < 0.62) condition = "NIGHT GLARE";
  else if (haze >= 0.68) condition = "DENSE FOG";
  else if (haze >= 0.4) condition = "LIGHT FOG";
  else if (wetHint || (highlight > 0.1 && luma < 0.48 && haze < 0.4)) condition = "WET ROAD";

  const vis = visibilityMeters(haze, luma, condition);
  const mu = condition === "WET ROAD" || condition === "DENSE FOG" ? 0.38 : condition === "NIGHT GLARE" ? 0.45 : 0.62;
  const safe = safeSpeedKmh(vis, mu);
  return {
    condition,
    visibilityM: vis,
    visibilityLabel: vis >= 200 ? "200m+" : `~${vis}m`,
    safeSpeedKmh: safe,
    haze,
    luma,
  };
}

function visibilityMeters(haze: number, luma: number, condition: ConditionId): number {
  let v = 28 + (1 - haze) * (1 - haze) * 420;
  if (condition === "NIGHT GLARE") v *= 0.72;
  if (luma < 0.18) v *= 0.8;
  return Math.max(18, Math.round(v));
}

export function safeSpeedKmh(visibilityM: number, mu: number): number {
  const budget = Math.max(12, visibilityM * 0.72);
  const g = 9.81;
  const reaction = 1.05;
  let best = 15;
  for (let kmh = 15; kmh <= 110; kmh += 1) {
    const v = kmh / 3.6;
    const stop = v * reaction + (v * v) / (2 * mu * g);
    if (stop <= budget) best = kmh;
    else break;
  }
  return best;
}
