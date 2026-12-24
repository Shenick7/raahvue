import type { SceneStats } from "../types";
import type { ConditionId, VisibilityReading } from "./types";

export function readVisibility(stats: SceneStats, wetHint = false, meteoVisibilityM: number | null = null): VisibilityReading {
  const haze = stats.haze;
  const luma = stats.luma;
  const highlight = stats.highlight;
  let condition: ConditionId = "CLEAR";
  if (luma < 0.24 && haze < 0.62) condition = "NIGHT GLARE";
  else if (haze >= 0.68) condition = "DENSE FOG";
  else if (haze >= 0.4) condition = "LIGHT FOG";
  else if (wetHint || (highlight > 0.1 && luma < 0.48 && haze < 0.4)) condition = "WET ROAD";

  const hazeClass = hazeClassOf(haze, condition);
  const vis = meteoVisibilityM != null && Number.isFinite(meteoVisibilityM) ? Math.round(meteoVisibilityM) : null;
  return {
    condition,
    visibilityLabel:
      vis != null
        ? `${vis} m · Open-Meteo`
        : `Haze: ${hazeClass} · est. from camera contrast`,
    haze,
    luma,
    hazeClass,
    meteoVisibilityM: vis,
  };
}

function hazeClassOf(haze: number, condition: ConditionId): VisibilityReading["hazeClass"] {
  if (condition === "DENSE FOG" || haze >= 0.68) return "Heavy";
  if (condition === "LIGHT FOG" || haze >= 0.4) return "Moderate";
  if (haze >= 0.22) return "Light";
  return "Clear";
}
