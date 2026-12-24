import type { PresetId, TuneParams } from "./types";

export const PRESET_META: { id: Exclude<PresetId, "custom">; label: string; hint: string }[] = [
  { id: "focus", label: "Raah Focus", hint: "Bring out continuous edges in mist and glare" },
  { id: "auto", label: "Smart Auto", hint: "Adapts to haze and light" },
  { id: "light", label: "Light Fog", hint: "Natural color-preserving dehaze" },
  { id: "dense", label: "Dense Fog", hint: "Veil removal, lane glow and road contrast" },
  { id: "beam", label: "Night High-Beam & Rain Glare", hint: "Suppress oncoming LED high-beams and wet-road glare; lift shoulders and lane markings" },
  { id: "night", label: "Night Boost", hint: "Shadow lift and glare control" },
  { id: "rain", label: "Rain & Glare", hint: "Wet-road specular taming" },
  { id: "lane", label: "Edge highlight", hint: "Edge accent for lanes and curbs" },
  { id: "amber", label: "Amber Night", hint: "Cockpit monochrome vision" },
  { id: "off", label: "Off", hint: "Raw camera passthrough" },
];

const BASE: TuneParams = {
  focus: 0,
  dehaze: 0.55,
  contrast: 0.45,
  glare: 0.2,
  shadow: 0.15,
  sharp: 0.2,
  edge: 0,
  warmth: 0,
  scale: 1,
  omega: 0.6,
  cgain: 2.5,
  flat: 0.3,
  expo: 1.1,
  gam: 0.95,
  nr: 0.3,
  dn: 0.3,
  mono: 0,
  beam: 0,
};

function pack(p: Partial<TuneParams>): TuneParams {
  return { ...BASE, ...p };
}

export const PRESETS: Record<Exclude<PresetId, "custom" | "auto">, TuneParams> = {
  focus: pack({
    focus: 1,
    dehaze: 0.90,
    glare: 0.42,
    shadow: 0.22,
    contrast: 0.62,
    sharp: 0.22,
    nr: 0.30,
    dn: 0.40,
    omega: 0.90,
    cgain: 4.6,
    flat: 0.46,
    expo: 1.16,
    gam: 0.90,
  }),
  light: pack({
    focus: 0.18,
    dehaze: 0.52,
    contrast: 0.36,
    glare: 0.16,
    shadow: 0.10,
    sharp: 0.20,
    edge: 0,
    warmth: 0,
    omega: 0.56,
    cgain: 2.6,
    flat: 0.26,
    expo: 1.08,
    gam: 0.96,
    nr: 0.28,
    dn: 0.28,
    mono: 0,
  }),
  dense: pack({
    // Tuned on Shenick's two raw night-fog videos (24 Dec): strong lane-ridge
    // glow + glare knee; earlier edge 0.12/glare 0.24 read as "barely different".
    focus: 0.42,
    dehaze: 0.92,
    contrast: 0.64,
    glare: 0.55,
    shadow: 0.30,
    sharp: 0.42,
    edge: 0.55,
    warmth: 0,
    omega: 0.90,
    cgain: 5.8,
    flat: 0.45,
    expo: 1.24,
    gam: 0.84,
    nr: 0.42,
    dn: 0.50,
    mono: 0,
  }),
  beam: pack({
    focus: 0.24,
    dehaze: 0.26,
    contrast: 0.54,
    glare: 0.90,
    shadow: 0.52,
    sharp: 0.26,
    edge: 0.08,
    warmth: 0,
    omega: 0.24,
    cgain: 3.8,
    flat: 0.26,
    expo: 1.20,
    gam: 0.88,
    nr: 0.66,
    dn: 0.76,
    mono: 0,
    beam: 1,
  }),
  night: pack({
    dehaze: 0.30,
    contrast: 0.42,
    focus: 0.28,
    glare: 0.94,
    shadow: 0.46,
    sharp: 0.18,
    edge: 0.10,
    warmth: 0,
    omega: 0.28,
    cgain: 2.8,
    flat: 0.34,
    expo: 1.28,
    gam: 0.86,
    nr: 0.62,
    dn: 0.7,
    mono: 0,
  }),
  rain: pack({
    focus: 0.36,
    dehaze: 0.46,
    contrast: 0.74,
    glare: 0.98,
    shadow: 0.30,
    sharp: 0.40,
    edge: 0,
    warmth: 0,
    omega: 0.48,
    cgain: 4.2,
    flat: 0.32,
    expo: 1.14,
    gam: 0.90,
    nr: 0.38,
    dn: 0.4,
    mono: 0,
  }),
  lane: pack({
    dehaze: 0.84,
    contrast: 0.84,
    glare: 0.36,
    shadow: 0.26,
    sharp: 0.55,
    edge: 0.72,
    warmth: 0.22,
    omega: 0.86,
    cgain: 5.8,
    flat: 0.58,
    expo: 1.18,
    gam: 0.84,
    nr: 0.42,
    dn: 0.55,
    mono: 0.35,
    focus: 0.55,
  }),
  amber: pack({
    dehaze: 0.86,
    contrast: 0.8,
    glare: 0.7,
    shadow: 0.55,
    sharp: 0.42,
    edge: 0.45,
    warmth: 1,
    omega: 0.88,
    cgain: 5.4,
    flat: 0.6,
    expo: 1.35,
    gam: 0.78,
    nr: 0.5,
    dn: 0.6,
    mono: 1,
    focus: 0.4,
  }),
  off: pack({
    dehaze: 0,
    contrast: 0,
    glare: 0,
    shadow: 0,
    sharp: 0,
    edge: 0,
    warmth: 0,
    omega: 0,
    cgain: 1,
    flat: 0,
    expo: 1,
    gam: 1,
    nr: 0,
    dn: 0,
    mono: 0,
  }),
};

export function cloneParams(p: TuneParams): TuneParams {
  return { ...p };
}

export function applyTune(p: TuneParams, remap = true): TuneParams {
  const next = { ...p };
  if (!remap) return next;
  next.omega = clamp(p.dehaze, 0, 1);
  next.cgain = 1 + p.contrast * 5.2;
  next.flat = 0.08 + p.contrast * 0.42;
  return next;
}

export function syncSliderTune(p: TuneParams, key: string): TuneParams {
  const next = { ...p };
  if (key === "dehaze") next.omega = clamp(next.dehaze, 0, 1);
  if (key === "contrast") {
    next.cgain = 1 + next.contrast * 5.2;
    next.flat = 0.08 + next.contrast * 0.42;
  }
  return next;
}

export function autoTarget(haze: number, luma: number, highlight: number, scale: number): TuneParams {
  const fog = smoothstep(0.22, 0.78, haze);
  const night = (1 - smoothstep(0.1, 0.32, luma)) * (1 - fog * 0.35);
  const glareAmt = Math.max(highlight, night * 0.55);
  // Real night-fog video: road-band haze 0.46-0.78 at luma <0.25.
  // Dehaze hard, keep shadow lift low so the fog veil is pulled down,
  // and add a little edge accent for lane paint.
  const nightFog = fog * (1 - smoothstep(0.18, 0.4, luma));
  const dehaze = mix(0.16, 0.80, fog);
  const contrast = mix(0.22, 0.62, fog) + night * 0.06;
  return applyTune(
    pack({
      focus: 0.18 + 0.36 * fog + 0.10 * night,
      dehaze,
      contrast: clamp(contrast, 0, 1),
      glare: clamp(mix(0.16, 0.88, glareAmt), 0, 1),
      shadow: clamp(mix(0.1, 0.8, night) * (1 - nightFog * 0.75), 0, 1),
      sharp: mix(0.18, 0.42, fog),
      edge: nightFog * 0.45,
      warmth: 0,
      scale,
      expo: mix(1.08, 1.26, fog) + night * 0.18,
      gam: mix(0.96, 0.84, fog) - night * 0.06,
      nr: mix(0.26, 0.48, Math.max(fog, night)),
      dn: mix(0.26, 0.52, Math.max(fog, night)),
      mono: 0,
    }),
  );
}

export const DEFAULT_STRENGTH = 0.9;

export function lerpParams(a: TuneParams, b: TuneParams, t: number): TuneParams {
  const out = { ...a };
  (Object.keys(a) as (keyof TuneParams)[]).forEach((k) => {
    out[k] = a[k] + (b[k] - a[k]) * t;
  });
  return out;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

export const STORE_KEY = "raahvue.filters.v3";
