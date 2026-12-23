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

  const hist = stats.hist;
  const total = hist.reduce((sum, value) => sum + value, 0);
  const deviation = hist.reduce((sum, value, i) =>
    sum + value * Math.abs((i + 0.5) / hist.length - luma), 0) / Math.max(1, total);
  return {
    condition,
    visibilityLabel: !total ? "Waiting" : luma < 0.15 ? "Low light" : deviation < 0.07 ? "Low contrast" : "Camera",
    haze,
    luma,
  };
}

