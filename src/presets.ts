import type { PresetId, TuneParams } from "./types";

export const PRESET_META: { id: Exclude<PresetId, "custom">; label: string; hint: string }[] = [
  { id: "dense", label: "Dense Fog", hint: "Deep transmission recovery" },
  { id: "focus", label: "Raah Focus", hint: "Bring out continuous edges in mist and glare" },
  { id: "auto", label: "Smart Auto", hint: "Adapts to haze and light" },
  { id: "light", label: "Light Fog", hint: "Natural color-preserving dehaze" },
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
};

function pack(p: Partial<TuneParams>): TuneParams {
  return { ...BASE, ...p };
}

export const PRESETS: Record<Exclude<PresetId, "custom" | "auto">, TuneParams> = {
  focus: pack({
    focus: 1,
    dehaze: 0.90,
    glare: 0.48,
    shadow: 0.30,
    contrast: 0.62,
    sharp: 0.18,
    nr: 0.30,
    dn: 0.46,
  }),
  light: pack({
    focus: 0.18,
    dehaze: 0.72,
    contrast: 0.54,
    glare: 0.18,
    shadow: 0.12,
    sharp: 0.18,
    edge: 0,
    warmth: 0,
    omega: 0.72,
    cgain: 3.8,
    flat: 0.4,
    expo: 1.14,
    gam: 0.9,
    nr: 0.34,
    dn: 0.28,
    mono: 0,
  }),
  dense: pack({
    focus: 0.35,
    dehaze: 0.88,
    contrast: 0.77,
    glare: 0.22,
    shadow: 0.18,
    sharp: 0.12,
    edge: 0.08,
    warmth: 0,
    omega: 0.88,
    cgain: 5.0,
    flat: 0.55,
    expo: 1.25,
    gam: 0.85,
    nr: 0.42,
    dn: 0.36,
    mono: 0,
  }),
  night: pack({
    dehaze: 0.48,
    contrast: 0.48,
    focus: 0.48,
    glare: 0.94,
    shadow: 0.32,
    sharp: 0.3,
    edge: 0.22,
    warmth: 0,
    omega: 0.22,
    cgain: 2.3,
    flat: 0.24,
    expo: 1.2,
    gam: 0.9,
    nr: 0.62,
    dn: 0.7,
    mono: 0,
  }),
  rain: pack({
    focus: 0.45,
    dehaze: 0.5,
    contrast: 0.78,
    glare: 0.98,
    shadow: 0.36,
    sharp: 0.42,
    edge: 0,
    warmth: 0,
    omega: 0.52,
    cgain: 4.4,
    flat: 0.34,
    expo: 1.18,
    gam: 0.88,
    nr: 0.38,
    dn: 0.4,
    mono: 0,
  }),
  lane: pack({
    dehaze: 0.82,
    contrast: 0.84,
    glare: 0.4,
    shadow: 0.3,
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

export function applyTune(p: TuneParams): TuneParams {
  return {
    ...p,
    dehaze: clamp(p.dehaze, 0, 1),
    contrast: clamp(p.contrast, 0, 1),
    glare: clamp(p.glare, 0, 1),
    shadow: clamp(p.shadow, 0, 1),
    sharp: clamp(p.sharp, 0, 1),
    edge: clamp(p.edge, 0, 1),
    warmth: clamp(p.warmth, 0, 1),
    scale: clamp(p.scale, 0.5, 1.25),
    omega: clamp(p.omega, 0, 1),
    cgain: clamp(p.cgain, 1, 8),
    flat: clamp(p.flat, 0, 1),
    expo: clamp(p.expo, 0.6, 1.8),
    gam: clamp(p.gam, 0.5, 1.4),
    nr: clamp(p.nr, 0, 1),
    dn: clamp(p.dn, 0, 1),
    mono: clamp(p.mono, 0, 1),
    focus: clamp(p.focus, 0, 1),
  };
}

export function syncSliderTune(p: TuneParams, key: string): TuneParams {
  const next = { ...p };
  if (key === "dehaze") next.omega = clamp(next.dehaze, 0, 1);
  if (key === "contrast") {
    next.cgain = 1 + next.contrast * 5.2;
    next.flat = 0.08 + next.contrast * 0.42;
  }
  return applyTune(next);
}

export function autoTarget(haze: number, luma: number, highlight: number, scale: number): TuneParams {
  const fog = smoothstep(0.22, 0.78, haze);
  const night = (1 - smoothstep(0.1, 0.32, luma)) * (1 - fog * 0.35);
  const glareAmt = Math.max(highlight, night * 0.55);
  // Real night-fog video: road-band haze 0.46-0.78 at luma <0.25.
  // Dehaze hard, keep shadow lift low so the fog veil is pulled down,
  // and add a little edge accent for lane paint.
  const nightFog = fog * (1 - smoothstep(0.18, 0.4, luma));
  const dehaze = mix(0.22, 0.88, fog);
  const contrast = mix(0.28, 0.77, fog) + night * 0.04;
  return applyTune(
    pack({
      focus: 0.18 + 0.28 * fog + 0.1 * night,
      dehaze,
      contrast: clamp(contrast, 0, 1),
      glare: clamp(mix(0.16, 0.88, glareAmt), 0, 1),
      shadow: clamp(mix(0.1, 0.8, night) * (1 - nightFog * 0.75), 0, 1),
      sharp: mix(0.14, 0.28, fog),
      edge: nightFog * 0.18,
      warmth: night * 0.08,
      scale,
      omega: mix(0.28, 0.88, fog),
      cgain: mix(2.2, 5.0, fog),
      flat: mix(0.2, 0.55, fog),
      expo: mix(1.08, 1.25, fog) + night * 0.12,
      gam: mix(0.96, 0.85, fog) - night * 0.04,
      nr: mix(0.28, 0.44, Math.max(fog, night)),
      dn: mix(0.24, 0.38, Math.max(fog, night)),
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

export const STORE_KEY = "raahvue.filters.v4";
