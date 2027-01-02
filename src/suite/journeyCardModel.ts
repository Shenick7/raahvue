import { formatClock } from "./planner";
import type { RouteIntel } from "./routeIntel";
import {
  airChipText,
  fogChipText,
  smokeChipText,
  type AirChip,
  type FogChip,
  type JourneyIntelBundle,
  type PlaceIntel,
  type SmokeChip,
} from "./journeyIntel";

export type CardSize = "story" | "square";

export interface CardStop {
  name: string;
  detail: string | null;
}

export interface CardChip {
  label: string;
  value: string;
}

export interface RouteLonLat {
  lon: number;
  lat: number;
}

export interface JourneyCardModel {
  title: string;
  origin: string;
  destination: string;
  distanceText: string | null;
  durationText: string | null;
  departText: string | null;
  arriveText: string | null;
  stops: CardStop[];
  originChips: CardChip[];
  destChips: CardChip[];
  notes: string[];
  attribution: string[];
  generatedAtIST: string;
  shareUrl: string;
  fallback: boolean;
  /** Actual OSRM polyline as [lon, lat] pairs. Empty when routing fell back. */
  routePath: RouteLonLat[];
}

export function routePathFromGeometry(geometry: [number, number][], fallback: boolean): RouteLonLat[] {
  if (fallback || geometry.length < 2) return [];
  const path: RouteLonLat[] = [];
  for (const pair of geometry) {
    const lon = pair[0];
    const lat = pair[1];
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    path.push({ lon, lat });
  }
  return path.length >= 2 ? path : [];
}

export function projectRoutePath(
  path: RouteLonLat[],
  box: { x: number; y: number; w: number; h: number },
  pad = 28,
): { x: number; y: number }[] {
  if (path.length < 2) return [];
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const p of path) {
    minLon = Math.min(minLon, p.lon);
    maxLon = Math.max(maxLon, p.lon);
    minLat = Math.min(minLat, p.lat);
    maxLat = Math.max(maxLat, p.lat);
  }
  const midLat = ((minLat + maxLat) / 2) * (Math.PI / 180);
  const lonSpan = Math.max((maxLon - minLon) * Math.cos(midLat), 0.0001);
  const latSpan = Math.max(maxLat - minLat, 0.0001);
  const innerW = Math.max(1, box.w - pad * 2);
  const innerH = Math.max(1, box.h - pad * 2);
  const scale = Math.min(innerW / lonSpan, innerH / latSpan);
  const drawW = lonSpan * scale;
  const drawH = latSpan * scale;
  const ox = box.x + pad + (innerW - drawW) / 2;
  const oy = box.y + pad + (innerH - drawH) / 2;
  return path.map((p) => ({
    x: ox + (p.lon - minLon) * Math.cos(midLat) * scale,
    y: oy + (maxLat - p.lat) * scale,
  }));
}

export function sharePageUrl(origin: string, destination: string, depart?: string): string {
  const url = new URL("https://raahvue.pages.dev/share");
  if (origin.trim()) url.searchParams.set("origin", origin.trim());
  if (destination.trim()) url.searchParams.set("destination", destination.trim());
  if (depart) url.searchParams.set("depart", depart);
  return url.toString();
}

export function parseDepartParam(raw: string | null): { hour: number; minute: number } | null {
  if (!raw) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }
  return { hour, minute };
}

export function addDuration(
  hour: number,
  minute: number,
  durationMin: number,
): { hour: number; minute: number; dayOffset: number } | null {
  if (!Number.isFinite(durationMin) || durationMin <= 0) return null;
  const total = hour * 60 + minute + Math.round(durationMin);
  const dayOffset = Math.floor(total / (24 * 60));
  const wrapped = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
  return { hour: Math.floor(wrapped / 60), minute: wrapped % 60, dayOffset };
}

export function formatIstStamp(now = new Date()): string {
  return (
    now.toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }) + " IST"
  );
}

function shortPlace(label: string): string {
  return label.split(",")[0]?.trim() || label;
}

function visDetail(visibilityM: number | null): string | null {
  if (visibilityM == null || !Number.isFinite(visibilityM)) return null;
  if (visibilityM >= 1000) return `${(visibilityM / 1000).toFixed(1)} km vis`;
  return `${Math.round(visibilityM)} m vis`;
}

function chipsFor(place: PlaceIntel): CardChip[] {
  const chips: CardChip[] = [];
  if (place.fog) chips.push({ label: "Fog / smoke", value: fogChipText(place.fog) });
  if (place.smoke) chips.push({ label: "Fires 24h", value: smokeChipText(place.smoke) });
  if (place.air) chips.push({ label: "Air quality", value: airChipText(place.air) });
  return chips;
}

function attributionLines(intel: JourneyIntelBundle | null, route: RouteIntel): string[] {
  const lines: string[] = [];
  if (intel?.metar && (intel.origin.fog || intel.destination.fog)) {
    const stamp = intel.metar.sourceUpdatedAtIST ?? intel.metar.fetchedAtIST;
    lines.push(`${intel.metar.source.attribution} · ${stamp}`);
  }
  if (intel?.aqi && (intel.origin.air || intel.destination.air)) {
    const stamp = intel.aqi.sourceUpdatedAtIST ?? intel.aqi.fetchedAtIST;
    lines.push(`${intel.aqi.source.attribution} · PM2.5 city average, not official AQI · ${stamp}`);
  }
  if (intel?.firms && (intel.origin.smoke || intel.destination.smoke)) {
    const stamp = intel.firms.sourceUpdatedAtIST ?? intel.firms.fetchedAtIST;
    lines.push(`${intel.firms.source.attribution} · ${stamp}`);
  }
  if (!route.weatherOffline) {
    lines.push("Route visibility samples: Open-Meteo.com");
  }
  if (!route.fallback && route.distanceKm != null) {
    lines.push("Road distance and duration: OSRM");
  }
  return lines;
}

export function buildJourneyCardModel(
  route: RouteIntel,
  intel: JourneyIntelBundle | null,
  depart: { hour: number; minute: number } | null,
  now = new Date(),
): JourneyCardModel {
  const origin = shortPlace(route.origin.label);
  const destination = shortPlace(route.destination.label);
  const notes: string[] = [];
  const distanceOk =
    !route.fallback &&
    route.distanceKm != null &&
    Number.isFinite(route.distanceKm) &&
    route.distanceKm > 0;
  const durationOk =
    !route.fallback &&
    route.durationMin != null &&
    Number.isFinite(route.durationMin) &&
    route.durationMin > 0;

  if (route.fallback) {
    notes.push("Road routing was unavailable, so distance, duration and arrival time are omitted.");
  }
  if (route.weatherOffline) {
    notes.push("Hourly route visibility was unavailable.");
  }
  if (route.cached) notes.push("Route forecast served from the local cache.");
  if (intel?.errors.length) notes.push(...intel.errors);

  const stops: CardStop[] = [
    {
      name: origin,
      detail: visDetail(route.segments[0]?.visibilityM ?? null),
    },
  ];
  if (!route.fallback && route.segments.length > 2) {
    const midIndexes = [Math.floor(route.segments.length / 3), Math.floor((2 * route.segments.length) / 3)];
    for (const idx of midIndexes) {
      const seg = route.segments[idx];
      if (!seg || idx === 0 || idx === route.segments.length - 1) continue;
      if (!Number.isFinite(seg.km)) continue;
      stops.push({
        name: `${seg.km.toFixed(0)} km`,
        detail: visDetail(seg.visibilityM),
      });
    }
  }
  stops.push({
    name: destination,
    detail: visDetail(route.segments[route.segments.length - 1]?.visibilityM ?? null),
  });

  let departText: string | null = null;
  let arriveText: string | null = null;
  if (depart) {
    departText = formatClock(depart.hour, depart.minute);
    if (durationOk) {
      const arrive = addDuration(depart.hour, depart.minute, route.durationMin as number);
      if (arrive) {
        arriveText = formatClock(arrive.hour, arrive.minute) + (arrive.dayOffset > 0 ? " +1 day" : "");
      }
    }
  }

  const originChips = intel ? chipsFor(intel.origin) : [];
  const destChips = intel ? chipsFor(intel.destination) : [];
  if (intel && !originChips.length) notes.push(`No live fog or air-quality reading matched ${origin}.`);
  if (intel && !destChips.length) notes.push(`No live fog or air-quality reading matched ${destination}.`);

  return {
    title: `${origin} → ${destination}`,
    origin,
    destination,
    distanceText: distanceOk ? `${Math.round(route.distanceKm as number)} km` : null,
    durationText: durationOk ? `${Math.round(route.durationMin as number)} min` : null,
    departText,
    arriveText,
    stops,
    originChips,
    destChips,
    notes,
    attribution: attributionLines(intel, route),
    generatedAtIST: formatIstStamp(now),
    shareUrl: "raahvue.pages.dev",
    fallback: route.fallback,
    routePath: routePathFromGeometry(route.geometry, route.fallback),
  };
}

export function cardSizePx(size: CardSize): { width: number; height: number } {
  return size === "story" ? { width: 1080, height: 1920 } : { width: 1080, height: 1080 };
}

export type { FogChip, AirChip, SmokeChip };
