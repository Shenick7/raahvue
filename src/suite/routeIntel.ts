import { t } from "../i18n";
import { fetchJson } from "./net";

export interface LatLon {
  lat: number;
  lon: number;
  label: string;
  /** Where the coordinates came from. "known" = built-in fallback table. */
  source?: "geocoded" | "known" | "gps";
  /** User-visible note when coordinates are not from the geocoder. */
  geocodeNote?: string;
}

export interface RoutePoint extends LatLon {
  km: number;
}

export interface HourSample {
  time: string;
  visibilityM: number | null;
  weatherCode: number | null;
  precipitation: number | null;
  humidity: number | null;
  tempC: number | null;
  dewC: number | null;
}

export interface SegmentForecast {
  km: number;
  lat: number;
  lon: number;
  visibilityM: number | null;
  weatherCode: number | null;
  precipitation: number | null;
  humidity: number | null;
  tempC: number | null;
  dewC: number | null;
  hours: HourSample[];
}

export interface RouteIntel {
  origin: LatLon;
  destination: LatLon;
  /**
   * Road distance/duration from the router. Null when routing fell back to
   * an approximate corridor (or the router returned no usable value) —
   * never an invented estimate.
   */
  distanceKm: number | null;
  durationMin: number | null;
  /** Set when an endpoint used built-in coordinates; shown in route status. */
  geocodeNote?: string;
  geometry: [number, number][];
  segments: SegmentForecast[];
  nextClearKm: number | null;
  nextClearLabel: string;
  fallback: boolean;
  weatherOffline: boolean;
  utcOffsetSeconds: number;
  timezone: string;
  fetchedAt: number;
}

export const ROUTE_PRESETS: { id: string; origin: string; destination: string }[] = [
  { id: "ambur-blr", origin: "Ambur", destination: "Bengaluru" },
  { id: "delhi-agra", origin: "Delhi", destination: "Agra" },
  { id: "chennai-vellore", origin: "Chennai", destination: "Vellore" },
  { id: "blr-mysuru", origin: "Bengaluru", destination: "Mysuru" },
];

const CACHE_KEY = "raahvue.routeIntel.v3";

const KNOWN: Record<string, LatLon> = {
  ambur: { lat: 12.79163, lon: 78.71644, label: "Ambur, Tamil Nadu" },
  bengaluru: { lat: 12.9716, lon: 77.5946, label: "Bengaluru, Karnataka" },
  bangalore: { lat: 12.9716, lon: 77.5946, label: "Bengaluru, Karnataka" },
  delhi: { lat: 28.6139, lon: 77.209, label: "Delhi" },
  agra: { lat: 27.1767, lon: 78.0081, label: "Agra, Uttar Pradesh" },
  chennai: { lat: 13.0827, lon: 80.2707, label: "Chennai, Tamil Nadu" },
  vellore: { lat: 12.9165, lon: 79.1325, label: "Vellore, Tamil Nadu" },
  mysuru: { lat: 12.2958, lon: 76.6394, label: "Mysuru, Karnataka" },
  mysore: { lat: 12.2958, lon: 76.6394, label: "Mysuru, Karnataka" },
};

interface ForecastRow {
  timezone?: string;
  utc_offset_seconds?: number;
  hourly?: {
    time?: string[];
    visibility?: (number | null)[];
    weather_code?: (number | null)[];
    precipitation?: (number | null)[];
    relative_humidity_2m?: (number | null)[];
    temperature_2m?: (number | null)[];
    dew_point_2m?: (number | null)[];
  };
}

export async function geocodePlace(name: string): Promise<LatLon> {
  const key = name.trim().toLowerCase();
  try {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=1&language=en&format=json`;
    const json = await fetchJson<{ results?: { name: string; latitude: number; longitude: number; admin1?: string }[] }>(url);
    const hit = json.results?.[0];
    if (!hit) throw new Error("Place not found: " + name);
    return {
      lat: hit.latitude,
      lon: hit.longitude,
      label: hit.admin1 ? `${hit.name}, ${hit.admin1}` : hit.name,
      source: "geocoded",
    };
  } catch (err) {
    const known = KNOWN[key];
    if (known) {
      // Built-in coordinates are a fallback, not a geocoder result: label
      // them so the route status can say so instead of using them silently.
      return {
        ...known,
        source: "known",
        geocodeNote: `Approx. built-in coordinates used for ${known.label} (geocoder unavailable)`,
      };
    }
    throw err instanceof Error ? err : new Error("Geocoding failed");
  }
}

export async function buildRouteIntel(originName: string, destName: string, originFix?: LatLon, isCurrent = () => true): Promise<RouteIntel> {
  const origin = originFix ?? (await geocodePlace(originName));
  const destination = await geocodePlace(destName);
  const routed = await fetchRoad(origin, destination);
  const points = sampleRoute(routed.geometry, routed.sampleDistanceKm, 10);
  let weatherOffline = false;
  let utcOffsetSeconds = browserOffsetSeconds();
  let timezone = "local";
  let segments: SegmentForecast[];
  try {
    const hourly = await fetchHourly(points);
    segments = hourly.segments;
    utcOffsetSeconds = hourly.utcOffsetSeconds;
    timezone = hourly.timezone;
  } catch {
    weatherOffline = true;
    segments = points.map((p) => emptySegment(p));
  }
  if (weatherOffline) {
    const cached = loadRouteCache();
    if (cached && sameRoute(cached, origin, destination)) {
      return refreshRouteNow({
        ...cached,
        origin,
        destination,
        geocodeNote: geocodeNoteFor(origin, destination),
        weatherOffline: true,
        fallback: routed.fallback || cached.fallback,
      });
    }
  }
  const intel = refreshRouteNow({
    origin,
    destination,
    distanceKm: routed.distanceKm,
    durationMin: routed.durationMin,
    geocodeNote: geocodeNoteFor(origin, destination),
    geometry: routed.geometry,
    segments,
    nextClearKm: null,
    nextClearLabel: "",
    fallback: routed.fallback,
    weatherOffline,
    utcOffsetSeconds,
    timezone,
    fetchedAt: Date.now(),
  });
  if (isCurrent() && !intel.weatherOffline) saveRouteCache(intel);
  return intel;
}

export function loadRouteCache(): RouteIntel | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RouteIntel;
    if (!fresh(parsed, Date.now())) return null;
    return refreshRouteNow({
      ...parsed,
      geocodeNote: parsed.geocodeNote ?? geocodeNoteFor(parsed.origin, parsed.destination),
      weatherOffline: !!parsed.weatherOffline,
      utcOffsetSeconds: parsed.utcOffsetSeconds ?? browserOffsetSeconds(),
      timezone: parsed.timezone ?? "local",
    });
  } catch {
    return null;
  }
}

function fresh(intel: RouteIntel, now: number): boolean {
  const age = now - intel.fetchedAt;
  return age >= 0 && age < 3600000;
}

export function refreshRouteNow(intel: RouteIntel, now = Date.now()): RouteIntel {
  const segments = intel.segments.map((seg) => {
    const sample = currentHourSample(seg.hours, intel.utcOffsetSeconds, now);
    if (!sample || !fresh(intel, now)) return { ...emptySegment(seg), hours: [] };
    return {
      ...seg,
      visibilityM: sample.visibilityM,
      weatherCode: sample.weatherCode,
      precipitation: sample.precipitation,
      humidity: sample.humidity,
      tempC: sample.tempC,
      dewC: sample.dewC,
    };
  });
  const next: RouteIntel = {
    ...intel,
    segments,
    // A fallback corridor has no road distance/duration, and a missing,
    // NaN or non-positive router value is no value at all: expose null
    // rather than a number the UI might present as measured.
    distanceKm: intel.fallback ? null : positiveOrNull(intel.distanceKm),
    durationMin: intel.fallback ? null : positiveOrNull(intel.durationMin),
    geocodeNote: intel.geocodeNote ?? geocodeNoteFor(intel.origin, intel.destination),
    weatherOffline: intel.weatherOffline || segments.some(s => s.visibilityM == null),
  };
  // Segment km along a fallback corridor are internal sample spacing only,
  // so there is no honest "clear in N km" to report.
  next.nextClearKm = intel.fallback ? null : nextClearKm(segments);
  next.nextClearLabel = intel.fallback ? "Unavailable" : nextClearLabel(segments);
  return next;
}

export function parseHourMs(time: string, offsetSec: number): number {
  const iso = time.length === 16 ? `${time}:00` : time;
  const asUtc = Date.parse(`${iso}Z`);
  if (!Number.isFinite(asUtc)) return Date.parse(time);
  return asUtc - offsetSec * 1000;
}

export function routeHourKey(atMs: number, offsetSec: number): string {
  const d = new Date(atMs + offsetSec * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  const h = String(d.getUTCHours()).padStart(2, "0");
  return `${y}-${m}-${day}T${h}:00`;
}

export function currentHourSample(hours: HourSample[], offsetSec: number, now = Date.now()): HourSample | null {
  if (!hours.length) return null;
  const key = routeHourKey(now, offsetSec);
  return hours.find((h) => h.time.startsWith(key)) ?? null;
}

export function segmentAtHour(segment: SegmentForecast, hourIsoPrefix: string): HourSample | null {
  return segment.hours.find((h) => h.time.startsWith(hourIsoPrefix)) ?? null;
}

async function fetchRoad(
  origin: LatLon,
  destination: LatLon,
): Promise<{
  geometry: [number, number][];
  distanceKm: number | null;
  durationMin: number | null;
  /** Internal spacing for forecast samples; not a displayed road distance. */
  sampleDistanceKm: number;
  fallback: boolean;
}> {
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${origin.lon},${origin.lat};${destination.lon},${destination.lat}?overview=full&geometries=geojson`;
    const json = await fetchJson<{
      code?: string;
      routes?: { distance: number; duration: number; geometry: { coordinates: [number, number][] } }[];
    }>(url);
    const route = json.routes?.[0];
    if (!route?.geometry?.coordinates?.length) throw new Error("osrm empty");
    const distanceKm = positiveOrNull(route.distance / 1000);
    const durationMin = positiveOrNull(route.duration / 60);
    if (distanceKm == null || durationMin == null) throw new Error("osrm invalid distance/duration");
    return {
      geometry: route.geometry.coordinates,
      distanceKm,
      durationMin,
      sampleDistanceKm: distanceKm,
      fallback: false,
    };
  } catch {
    // Routing unavailable: sample weather along a straight, approximate
    // corridor, but report no road distance or duration — inventing one
    // (e.g. straight-line x factor at an assumed speed) would mislead.
    const geometry = interpolate(origin, destination, 16);
    return {
      geometry,
      distanceKm: null,
      durationMin: null,
      sampleDistanceKm: haversineKm(origin, destination),
      fallback: true,
    };
  }
}

async function fetchHourly(
  points: RoutePoint[],
): Promise<{ segments: SegmentForecast[]; utcOffsetSeconds: number; timezone: string }> {
  const lats = points.map((p) => p.lat.toFixed(3)).join(",");
  const lons = points.map((p) => p.lon.toFixed(3)).join(",");
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}` +
    `&hourly=visibility,weather_code,precipitation,relative_humidity_2m,temperature_2m,dew_point_2m` +
    `&forecast_days=3&timezone=auto`;
  const json = await fetchJson<ForecastRow | ForecastRow[]>(url);
  const rows = Array.isArray(json) ? json : [json];
  const first = rows[0];
  if (!first?.hourly?.time?.length) throw new Error("Forecast failed");
  const utcOffsetSeconds = typeof first.utc_offset_seconds === "number" ? first.utc_offset_seconds : browserOffsetSeconds();
  const timezone = first.timezone || "local";
  const segments = points.map((p, i) => {
    const row = rows[i];
    if (!row?.hourly?.time?.length) throw new Error("Incomplete forecast");
    const h = row.hourly ?? {};
    const hours: HourSample[] = (h.time ?? []).map((time, idx) => ({
      time,
      visibilityM: num(h.visibility?.[idx]),
      weatherCode: num(h.weather_code?.[idx]),
      precipitation: num(h.precipitation?.[idx]),
      humidity: num(h.relative_humidity_2m?.[idx]),
      tempC: num(h.temperature_2m?.[idx]),
      dewC: num(h.dew_point_2m?.[idx]),
    }));
    const now = currentHourSample(hours, utcOffsetSeconds);
    return {
      km: p.km,
      lat: p.lat,
      lon: p.lon,
      visibilityM: now?.visibilityM ?? null,
      weatherCode: now?.weatherCode ?? null,
      precipitation: now?.precipitation ?? null,
      humidity: now?.humidity ?? null,
      tempC: now?.tempC ?? null,
      dewC: now?.dewC ?? null,
      hours,
    };
  });
  return { segments, utcOffsetSeconds, timezone };
}

function sampleRoute(geometry: [number, number][], sampleDistanceKm: number, count: number): RoutePoint[] {
  const n = Math.max(8, Math.min(12, count));
  const spacingKm = Number.isFinite(sampleDistanceKm) && sampleDistanceKm > 0 ? sampleDistanceKm : 0;
  const out: RoutePoint[] = [];
  for (let i = 0; i < n; i++) {
    const frac = i / (n - 1);
    const idx = Math.round(frac * (geometry.length - 1));
    const [lon, lat] = geometry[idx];
    // km is sample spacing along the (possibly approximate) corridor; the
    // label stays neutral so it is never read as a measured road position.
    out.push({ lat, lon, label: `Forecast sample ${i + 1}`, km: frac * spacingKm });
  }
  return out;
}

function positiveOrNull(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function geocodeNoteFor(origin?: LatLon, destination?: LatLon): string | undefined {
  const notes = [origin?.geocodeNote, destination?.geocodeNote].filter(
    (note): note is string => typeof note === "string" && note.length > 0,
  );
  return notes.length ? notes.join(" · ") : undefined;
}

function emptySegment(p: Pick<RoutePoint, "km" | "lat" | "lon">): SegmentForecast {
  return {
    km: p.km,
    lat: p.lat,
    lon: p.lon,
    visibilityM: null,
    weatherCode: null,
    precipitation: null,
    humidity: null,
    tempC: null,
    dewC: null,
    hours: [],
  };
}

function nextClearKm(segments: SegmentForecast[]): number | null {
  if (!segments.length) return null;
  if (segments.every((s) => s.visibilityM == null)) return null;
  if ((segments[0].visibilityM ?? 0) >= 1000) return 0;
  const hit = segments.find((s) => (s.visibilityM ?? 0) >= 1000);
  return hit ? hit.km : null;
}

export function nextClearLabel(segments: SegmentForecast[]): string {
  if (!segments.length || segments.some((s) => s.visibilityM == null)) return "Unavailable";
  const km = nextClearKm(segments);
  if (km === 0) return t("clearAhead");
  if (km == null) return t("fogAlong");
  const shown = km < 10 ? km.toFixed(1) : String(Math.round(km));
  return t("clearInKm", { km: shown });
}


function interpolate(a: LatLon, b: LatLon, n: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const frac = i / (n - 1);
    out.push([a.lon + (b.lon - a.lon) * frac, a.lat + (b.lat - a.lat) * frac]);
  }
  return out;
}

function haversineKm(a: LatLon, b: LatLon): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

function sameRoute(cached: RouteIntel, origin: LatLon, destination: LatLon): boolean {
  const near = (a: number, b: number) => Math.abs(a - b) < 0.001;
  return near(cached.origin.lat, origin.lat) && near(cached.origin.lon, origin.lon) && near(cached.destination.lat, destination.lat) && near(cached.destination.lon, destination.lon);
}

function saveRouteCache(intel: RouteIntel): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(intel));
  } catch {
    /* ignore */
  }
}

function browserOffsetSeconds(): number {
  return -new Date().getTimezoneOffset() * 60;
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

