import { t } from "../i18n";
import { parseHourMs, type HourSample, type RouteIntel } from "./routeIntel";

export interface FogPrediction {
  label: string;
  kind: "deteriorate" | "clearing" | "stable";
  minutes: number | null;
}

export function predictFog(intel: RouteIntel | null, demo: boolean, now = Date.now()): FogPrediction {
  if (demo) {
    const p = demoPrediction(now);
    return { ...p, label: `${t("demoTag")} · ${p.label}` };
  }
  // Never show a made-up prediction to a real driver: say plainly that there is no forecast yet.
  if (!intel) return { label: t("noForecast"), kind: "stable", minutes: null };
  if (intel.weatherOffline) return { label: t("forecastUnavailable"), kind: "stable", minutes: null };
  const hours = intel.segments[0]?.hours ?? [];
  return predictFromHours(hours, now, intel.utcOffsetSeconds);
}

export function predictFromHours(hours: HourSample[], now = Date.now(), offsetSec = 0): FogPrediction {
  if (hours.length < 2) return { label: t("stableVis"), kind: "stable", minutes: null };
  const current = nearestHour(hours, now, offsetSec);
  const foggyNow = isFoggy(current);
  for (let i = 0; i < hours.length; i++) {
    const h = hours[i];
    const at = parseHourMs(h.time, offsetSec);
    if (!Number.isFinite(at) || at < now - 20 * 60 * 1000) continue;
    const mins = Math.max(0, Math.round((at - now) / 60000));
    if (!foggyNow && isFoggy(h) && mins <= 180) {
      return { label: t("deteriorate", { min: Math.max(15, mins) }), kind: "deteriorate", minutes: mins };
    }
    if (foggyNow && !isFoggy(h) && mins <= 240) {
      return { label: t("clearing", { text: formatMins(mins) }), kind: "clearing", minutes: mins };
    }
  }
  return { label: t("stableVis"), kind: "stable", minutes: null };
}

export function demoPrediction(now = Date.now()): FogPrediction {
  const cycle = Math.floor(now / 1000) % 180;
  if (cycle < 90) {
    const left = 35 - Math.floor((cycle / 90) * 20);
    return { label: t("deteriorate", { min: Math.max(8, left) }), kind: "deteriorate", minutes: left };
  }
  return { label: t("clearing", { text: "1h 15m" }), kind: "clearing", minutes: 75 };
}

function nearestHour(hours: HourSample[], now: number, offsetSec: number): HourSample {
  let best = hours[0];
  let bestDt = Infinity;
  for (const h of hours) {
    const dt = Math.abs(parseHourMs(h.time, offsetSec) - now);
    if (dt < bestDt) {
      best = h;
      bestDt = dt;
    }
  }
  return best;
}

function isFoggy(h: HourSample): boolean {
  const visLow = h.visibilityM != null && h.visibilityM < 1000;
  const spread = h.tempC != null && h.dewC != null ? h.tempC - h.dewC : 99;
  const humid = (h.humidity ?? 0) >= 85 && spread <= 2.5;
  const codeFog = h.weatherCode === 45 || h.weatherCode === 48;
  return visLow || humid || codeFog;
}

function formatMins(mins: number): string {
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}
