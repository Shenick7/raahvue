import { t } from "../i18n";
import { currentHourSample, routeHourKey, type HourSample, type RouteIntel } from "./routeIntel";

export interface DepartureHour {
  hour: number;
  minute: number;
}

export interface DeparturePlan {
  label: string;
  hour: number;
  minute: number;
  worstVisM: number | null;
  fogRisk: number;
  rainChance: number;
  best: boolean;
  segments: { km: number; visibilityM: number | null; foggy: boolean }[];
}

export const DEFAULT_DEPARTURES: DepartureHour[] = [
  { hour: 5, minute: 0 },
  { hour: 7, minute: 0 },
  { hour: 9, minute: 0 },
];

export function compareDepartures(intel: RouteIntel, times: DepartureHour[], now = Date.now()): DeparturePlan[] {
  const plans = times.map((time) => scoreDeparture(intel, time, now));
  if (intel.weatherOffline || intel.fallback || plans.some(p => p.worstVisM == null)) return plans;
  let bestIdx = 0;
  let bestScore = -Infinity;
  plans.forEach((p, i) => {
    const vis = p.worstVisM ?? 0;
    const score = vis - p.fogRisk * 8 - p.rainChance * 4;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  });
  return plans.map((p, i) => ({ ...p, best: i === bestIdx }));
}

function scoreDeparture(intel: RouteIntel, time: DepartureHour, now: number): DeparturePlan {
  const offset = intel.utcOffsetSeconds ?? 0;
  const start = nextOccurrenceMs(now, time.hour, time.minute, offset);
  const driveMin = intel.durationMin;
  const segments = intel.segments.map((seg) => {
    const frac = intel.distanceKm > 0 ? seg.km / intel.distanceKm : 0;
    const at = start + frac * driveMin * 60 * 1000;
    const sample = currentHourSample(seg.hours, offset, at);
    return {
      km: seg.km,
      visibilityM: sample?.visibilityM ?? null,
      foggy: sample ? isFoggy(sample) : false,
      fogRiskHit: sample ? fogRiskHit(sample) : false,
      precip: sample?.precipitation ?? null,
    };
  });
  const visValues = segments.map((s) => s.visibilityM).filter((v): v is number => v != null);
  const worstVisM = visValues.length && segments.every(s => s.visibilityM != null && s.precip != null) ? Math.min(...visValues) : null;
  const fogHits = segments.filter((s) => s.fogRiskHit).length;
  const fogRisk = Math.round((fogHits / Math.max(1, segments.length)) * 100);
  const rainHits = segments.filter((s) => s.precip != null && s.precip > 0.1).length;
  const rainChance = Math.round((rainHits / Math.max(1, segments.length)) * 100);
  return {
    label: routeHourKey(start, offset).slice(5, 10) + " · " + formatClock(time.hour, time.minute),
    hour: time.hour,
    minute: time.minute,
    worstVisM,
    fogRisk,
    rainChance,
    best: false,
    segments: segments.map(({ km, visibilityM, foggy }) => ({ km, visibilityM, foggy })),
  };
}

function isFoggy(h: HourSample): boolean {
  const visLow = h.visibilityM != null && h.visibilityM < 1000;
  return visLow || h.weatherCode === 45 || h.weatherCode === 48;
}

function fogRiskHit(h: HourSample): boolean {
  const spread = h.tempC != null && h.dewC != null ? h.tempC - h.dewC : 99;
  const humid = (h.humidity ?? 0) >= 85 && spread <= 2.5;
  const visSoft = h.visibilityM != null && h.visibilityM < 3000;
  return isFoggy(h) || (humid && visSoft);
}

function nextOccurrenceMs(now: number, hour: number, minute: number, offsetSec: number): number {
  const local = new Date(now + offsetSec * 1000);
  let start =
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour, minute, 0, 0) - offsetSec * 1000;
  if (start < Math.floor(now / 60000) * 60000) start += 24 * 60 * 60 * 1000;
  return start;
}

export function formatClock(hour: number, minute: number): string {
  const h12 = ((hour + 11) % 12) + 1;
  const ampm = hour < 12 ? "AM" : "PM";
  return `${h12}:${String(minute).padStart(2, "0")} ${ampm}`;
}

export function formatVis(m: number | null): string {
  if (m == null) return "—";
  if (m >= 1000) return `${(m / 1000).toFixed(1)} km`;
  return `${Math.round(m)} m`;
}

export function fogWord(): string {
  return t("fogWord");
}
