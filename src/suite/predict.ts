import { t } from "../i18n";
import { currentHourSample, parseHourMs, type HourSample, type RouteIntel } from "./routeIntel";

export interface FogPrediction {
  label: string;
  kind: "deteriorate" | "clearing" | "stable" | "unknown";
  minutes: number | null;
}

export function predictFog(intel: RouteIntel | null, demo: boolean, now = Date.now()): FogPrediction {
  if (!intel) return { ...unavailable(), label: t("needRouteOrGps") };
  if (intel.weatherOffline) return unavailable();
  if (demo) return predictFromHours(intel.segments[0]?.hours ?? [], now, intel.utcOffsetSeconds);
  const hours = intel.segments[0]?.hours ?? [];
  return predictFromHours(hours, now, intel.utcOffsetSeconds);
}

export function predictFromHours(hours: HourSample[], now = Date.now(), offsetSec = 0): FogPrediction {
  const current = currentHourSample(hours, offsetSec, now);
  if (!current || ![0, 1, 2, 3].every((h) =>
    currentHourSample(hours, offsetSec, now + h * 3600000)?.visibilityM != null
  )) return unavailable();
  const foggyNow = isFoggy(current);
  for (let i = 0; i < hours.length; i++) {
    const h = hours[i];
    const at = parseHourMs(h.time, offsetSec);
    if (!Number.isFinite(at) || at <= now || h.visibilityM == null) continue;
    const mins = Math.max(0, Math.round((at - now) / 60000));
    if (!foggyNow && isFoggy(h) && mins <= 180) {
      return { label: t("deteriorate", { min: Math.max(1, mins) }), kind: "deteriorate", minutes: mins };
    }
    if (foggyNow && !isFoggy(h) && mins <= 240) {
      return { label: t("clearing", { text: formatMins(mins) }), kind: "clearing", minutes: mins };
    }
  }
  return { label: t("stableVis"), kind: "stable", minutes: null };
}

export function demoPrediction(now = Date.now()): FogPrediction {
  const cycle = Math.floor(now / 1000) % 180;
  const sim = (label: string) => "SIMULATED · ~sim " + label;
  if (cycle < 90) {
    const left = 35 - Math.floor((cycle / 90) * 20);
    return { label: sim(t("deteriorate", { min: Math.max(8, left) })), kind: "deteriorate", minutes: left };
  }
  return { label: sim(t("clearing", { text: "1h 15m" })), kind: "clearing", minutes: 75 };
}

function unavailable(): FogPrediction {
  return { label: t("forecastUnavailable"), kind: "unknown", minutes: null };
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
