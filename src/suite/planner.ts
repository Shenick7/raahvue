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
  /** Percent of route forecast samples at risk of fog; null when no plan. */
  fogRisk: number | null;
  /** Percent of route forecast samples with rain; null when no plan. */
  rainChance: number | null;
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
  if (!plannable(intel)) return plans;
  let bestIdx = -1;
  let bestScore = -Infinity;
  plans.forEach((p, i) => {
    if (p.worstVisM == null) return;
    const vis = p.worstVisM;
    const score = vis - (p.fogRisk ?? 0) * 8 - (p.rainChance ?? 0) * 4;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  });
  if (bestIdx < 0) return plans;
  return plans.map((p, i) => ({ ...p, best: i === bestIdx }));
}

/**
 * A departure plan needs a real routed duration/distance to place each
 * segment in time. A fallback corridor (or a null/NaN router value) has
 * neither, so planning must refuse rather than invent a drive time.
 * Cached hourly samples are enough even when the live weather fetch failed.
 */
function plannable(intel: RouteIntel): boolean {
  return (
    !intel.fallback &&
    intel.segments.some((seg) => seg.hours.length > 0) &&
    typeof intel.durationMin === "number" &&
    Number.isFinite(intel.durationMin) &&
    intel.durationMin > 0 &&
    typeof intel.distanceKm === "number" &&
    Number.isFinite(intel.distanceKm) &&
    intel.distanceKm > 0
  );
}

function scoreDeparture(intel: RouteIntel, time: DepartureHour, now: number): DeparturePlan {
  const offset = intel.utcOffsetSeconds ?? 0;
  const start = nextOccurrenceMs(now, time.hour, time.minute, offset);
  const label = dayLabel(routeHourKey(start, offset)) + " · " + formatClock(time.hour, time.minute);
  if (!plannable(intel)) {
    return {
      label,
      hour: time.hour,
      minute: time.minute,
      worstVisM: null,
      fogRisk: null,
      rainChance: null,
      best: false,
      segments: intel.segments.map((seg) => ({ km: seg.km, visibilityM: null, foggy: false })),
    };
  }
  const driveMin = intel.durationMin as number;
  const distanceKm = intel.distanceKm as number;
  const segments = intel.segments.map((seg) => {
    const frac = distanceKm > 0 ? seg.km / distanceKm : 0;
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
  const complete = visValues.length > 0 && segments.every((s) => s.visibilityM != null && s.precip != null);
  const worstVisM = complete ? Math.min(...visValues) : null;
  const fogHits = segments.filter((s) => s.fogRiskHit).length;
  const rainHits = segments.filter((s) => s.precip != null && s.precip > 0.1).length;
  return {
    label,
    hour: time.hour,
    minute: time.minute,
    worstVisM,
    fogRisk: complete ? Math.round((fogHits / Math.max(1, segments.length)) * 100) : null,
    rainChance: complete ? Math.round((rainHits / Math.max(1, segments.length)) * 100) : null,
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
  if (m == null || !Number.isFinite(m)) return "—";
  if (m >= 1000) return `${(m / 1000).toFixed(1)} km`;
  return `${Math.round(m)} m`;
}

export function fogWord(): string {
  return t("fogWord");
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-26T05:00" -> "26 Dec" (was "12-26", which reads as a US date). */
export function dayLabel(hourKey: string): string {
  const month = Number(hourKey.slice(5, 7));
  const day = Number(hourKey.slice(8, 10));
  return MONTHS[month - 1] ? `${day} ${MONTHS[month - 1]}` : hourKey.slice(5, 10);
}
