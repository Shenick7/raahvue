export type HazardKind = "vehicle" | "person" | "bike" | "animal" | "taillight" | "headlight";
export type Proximity = "far" | "mid" | "close";
export type ConditionId = "WAITING" | "DENSE FOG" | "LIGHT FOG" | "NIGHT GLARE" | "WET ROAD" | "CLEAR";
export type AiStatus = "cv" | "loading" | "ml" | "offline";

export interface Detection {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  score: number;
  kind: HazardKind;
  source: "ml" | "cv";
}

export interface Track extends Detection {
  id: number;
  proximity: Proximity;
  closing: boolean;
  alert: string | null;
}

export interface VisibilityReading {
  condition: ConditionId;
  visibilityLabel: string;
  haze: number;
  luma: number;
  hazeClass: "Heavy" | "Moderate" | "Light" | "Clear" | "Unknown";
  meteoVisibilityM: number | null;
}

export interface CopilotSnapshot {
  tracks: Track[];
  visibility: VisibilityReading;
  speedKmh: number | null;
  speedSource: "gps" | "demo" | "none";
  aiStatus: AiStatus;
  alerts: string[];
}
