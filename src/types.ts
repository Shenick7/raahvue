export type PresetId =
  | "focus"
  | "auto"
  | "light"
  | "dense"
  | "night"
  | "rain"
  | "lane"
  | "amber"
  | "sketch"
  | "off"
  | "custom";

export type DemoId = "highway" | "night" | "mountain" | "rain";

export type SourceKind = "camera" | "demo" | "image" | "video";

export interface TuneParams {
  focus: number;
  dehaze: number;
  contrast: number;
  glare: number;
  shadow: number;
  sharp: number;
  edge: number;
  warmth: number;
  scale: number;
  omega: number;
  cgain: number;
  flat: number;
  expo: number;
  gam: number;
  nr: number;
  dn: number;
  mono: number;
  /** 0 = photographic, 1 = simplified Road Sketch abstraction. */
  toon: number;
}

export interface SceneStats {
  airR: number;
  airG: number;
  airB: number;
  airA: number;
  haze: number;
  luma: number;
  highlight: number;
  hist: Uint32Array;
}

export interface FrameSource {
  kind: SourceKind;
  label: string;
  element: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement;
  width: () => number;
  height: () => number;
  tick?: (now: number) => void;
  stop: () => void;
}

export const TUNE_KEYS = [
  "focus",
  "dehaze",
  "contrast",
  "glare",
  "shadow",
  "sharp",
  "edge",
  "warmth",
  "scale",
] as const;

export type TuneKey = (typeof TUNE_KEYS)[number];
