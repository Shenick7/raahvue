import { t } from "../i18n";
import { parseHourMs, routeHourKey, type HourSample, type RouteIntel, type SegmentForecast } from "./routeIntel";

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
  const anyData = plans.some((p) => p.worstVisM != null);
  return plans.map((p, i) => ({ ...p, best: anyData && i === bestIdx }));
}

function scoreDeparture(intel: RouteIntel, time: DepartureHour, now: number): DeparturePlan {
  const offset = intel.utcOffsetSeconds ?? 0;
  const start = nextOccurrenceMs(now, time.hour, time.minute, offset);
  const driveMin = Math.max(20, intel.durationMin);
  const segments = intel.segments.map((seg) => {
    const frac = intel.distanceKm > 0 ? seg.km / intel.distanceKm : 0;
    const at = start + frac * driveMin * 60 * 1000;
    const sample = sampleAt(seg, at, offset);
    return {
      km: seg.km,
      visibilityM: sample?.visibilityM ?? seg.visibilityM,
      foggy: isFoggy(sample ?? hourFromSegment(seg)),
      fogRiskHit: fogRiskHit(sample ?? hourFromSegment(seg)),
      precip: sample?.precipitation ?? seg.precipitation ?? 0,
    };
  });
  const visValues = segments.map((s) => s.visibilityM).filter((v): v is number => v != null);
  const worstVisM = visValues.length ? Math.min(...visValues) : null;
  const fogHits = segments.filter((s) => s.fogRiskHit).length;
  const fogRisk = Math.round((fogHits / Math.max(1, segments.length)) * 100);
  const rainHits = segments.filter((s) => s.precip > 0.1).length;
  const rainChance = Math.round((rainHits / Math.max(1, segments.length)) * 100);
  return {
    label: formatClock(time.hour, time.minute),
    hour: time.hour,
    minute: time.minute,
    worstVisM,
    fogRisk,
    rainChance,
    best: false,
    segments: segments.map(({ km, visibilityM, foggy }) => ({ km, visibilityM, foggy })),
  };
}

function sampleAt(seg: SegmentForecast, at: number, offsetSec: number): HourSample | null {
  if (!seg.hours.length) return null;
  const key = routeHourKey(at, offsetSec);
  return seg.hours.find((h) => h.time.startsWith(key)) ?? nearest(seg.hours, at, offsetSec);
}

function nearest(hours: HourSample[], at: number, offsetSec: number): HourSample {
  let best = hours[0];
  let dt = Infinity;
  for (const h of hours) {
    const d = Math.abs(parseHourMs(h.time, offsetSec) - at);
    if (d < dt) {
      best = h;
      dt = d;
    }
  }
  return best;
}

function hourFromSegment(seg: SegmentForecast): HourSample {
  return {
    time: "",
    visibilityM: seg.visibilityM,
    weatherCode: seg.weatherCode,
    precipitation: seg.precipitation,
    humidity: seg.humidity,
    tempC: seg.tempC,
    dewC: seg.dewC,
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
  if (start < now - 30 * 60 * 1000) start += 24 * 60 * 60 * 1000;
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
