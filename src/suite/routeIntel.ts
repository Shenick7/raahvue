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
  /** Fractional index into `RouteIntel.geometry` for this sample. Optional on cached data. */
  geomIndex?: number;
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
  /** Fractional index into `RouteIntel.geometry`. Optional for cached forecasts saved before this field existed. */
  geomIndex?: number;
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
  /** True when this forecast was served from the local route cache. */
  cached?: boolean;
  /** Original query names, used to match the offline cache. */
  queryOrigin?: string;
  queryDestination?: string;
}

export const ROUTE_PRESETS: { id: string; origin: string; destination: string }[] = [
  { id: "ambur-blr", origin: "Ambur", destination: "Bengaluru" },
  { id: "delhi-agra", origin: "Delhi", destination: "Agra" },
  { id: "chennai-vellore", origin: "Chennai", destination: "Vellore" },
  { id: "blr-mysuru", origin: "Bengaluru", destination: "Mysuru" },
];

export const SAME_LOCATION_ERROR = "Origin and destination are the same location — choose two different places.";
export const CACHE_KEY = "raahvue.routeIntel.v4";
const LEGACY_CACHE_KEY = "raahvue.routeIntel.v3";
const CACHE_LIMIT = 5;
const ONLINE_FRESH_MS = 60 * 60 * 1000;
const OFFLINE_CACHE_MS = 12 * 60 * 60 * 1000;
const SAME_PLACE_KM = 0.5;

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

interface RouteCacheStore {
  routes: RouteIntel[];
}

export interface CacheLookup {
  originName?: string;
  destName?: string;
  origin?: LatLon;
  destination?: LatLon;
  offline?: boolean;
  now?: number;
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
  const offline = isOffline();
  let origin: LatLon;
  let destination: LatLon;
  try {
    origin = originFix ?? (await geocodePlace(originName));
    destination = await geocodePlace(destName);
  } catch (err) {
    const cached = findCachedRoute({
      originName,
      destName,
      origin: originFix,
      offline: true,
    });
    if (cached) return serveCachedRoute(cached, originFix);
    throw err instanceof Error ? err : new Error("Geocoding failed");
  }
  if (haversineKm(origin, destination) < SAME_PLACE_KM) {
    throw new Error(SAME_LOCATION_ERROR);
  }
  const routed = await fetchRoad(origin, destination);
  // About one forecast sample per 25 km so fog patches on long drives are
  // not skipped (a 750 km trip used to get one sample every ~80 km).
  const points = sampleRoute(routed.geometry, routed.sampleDistanceKm, samplesForKm(routed.distanceKm ?? routed.sampleDistanceKm));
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
    const cached = findCachedRoute({
      originName,
      destName,
      origin,
      destination,
      offline: offline || weatherOffline,
    });
    if (cached && hourlyCoversNow(cached)) {
      return serveCachedRoute(cached, origin, destination);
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
    queryOrigin: originName,
    queryDestination: destName,
  });
  if (isCurrent() && !intel.weatherOffline) saveRouteCache(intel);
  return intel;
}

export function loadRouteCache(lookup: CacheLookup = {}): RouteIntel | null {
  const now = lookup.now ?? Date.now();
  const offline = lookup.offline ?? isOffline();
  const hit = findCachedRoute({ ...lookup, offline, now });
  if (!hit) return null;
  return serveCachedRoute(hit);
}

export function saveRouteCache(intel: RouteIntel): void {
  try {
    const store = readCacheStore();
    const next = [
      intel,
      ...store.routes.filter((route) => !sameCachedRoute(route, intel)),
    ].slice(0, CACHE_LIMIT);
    localStorage.setItem(CACHE_KEY, JSON.stringify({ routes: next }));
  } catch {
    /* ignore */
  }
}

export function refreshRouteNow(intel: RouteIntel, now = Date.now()): RouteIntel {
  const segments = intel.segments.map((seg) => {
    const sample = currentHourSample(seg.hours, intel.utcOffsetSeconds, now);
    if (!sample) {
      return {
        ...seg,
        visibilityM: null,
        weatherCode: null,
        precipitation: null,
        humidity: null,
        tempC: null,
        dewC: null,
      };
    }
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
    weatherOffline: intel.weatherOffline || segments.some((s) => s.visibilityM == null),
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

export function samplesForKm(km: number): number {
  if (!Number.isFinite(km) || km <= 0) return 10;
  return Math.max(10, Math.min(24, Math.round(km / 25) + 1));
}

export function sampleRoute(geometry: [number, number][], sampleDistanceKm: number, count: number): RoutePoint[] {
  const n = Math.max(8, Math.min(24, count));
  if (!geometry.length) return [];
  const cum = cumulativeKm(geometry);
  const totalKm = cum[cum.length - 1] ?? 0;
  const spacingKm = totalKm > 0 ? totalKm : Number.isFinite(sampleDistanceKm) && sampleDistanceKm > 0 ? sampleDistanceKm : 0;
  const out: RoutePoint[] = [];
  for (let i = 0; i < n; i++) {
    const frac = n === 1 ? 0 : i / (n - 1);
    const targetKm = frac * totalKm;
    const sample = pointAtDistance(geometry, cum, targetKm);
    out.push({
      lat: sample.lat,
      lon: sample.lon,
      label: `Forecast sample ${i + 1}`,
      km: frac * spacingKm,
      geomIndex: sample.geomIndex,
    });
  }
  return out;
}

export function haversineKm(a: LatLon, b: LatLon): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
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
      geomIndex: p.geomIndex,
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

function cumulativeKm(geometry: [number, number][]): number[] {
  const cum = [0];
  for (let i = 1; i < geometry.length; i++) {
    const [lon0, lat0] = geometry[i - 1];
    const [lon1, lat1] = geometry[i];
    cum.push(cum[i - 1] + haversineKm({ lat: lat0, lon: lon0, label: "" }, { lat: lat1, lon: lon1, label: "" }));
  }
  return cum;
}

function pointAtDistance(
  geometry: [number, number][],
  cum: number[],
  targetKm: number,
): { lat: number; lon: number; geomIndex: number } {
  const last = geometry.length - 1;
  if (last <= 0) {
    const [lon, lat] = geometry[0];
    return { lat, lon, geomIndex: 0 };
  }
  const total = cum[last] ?? 0;
  if (total <= 0) {
    const [lon, lat] = geometry[0];
    return { lat, lon, geomIndex: 0 };
  }
  const clamped = Math.min(total, Math.max(0, targetKm));
  let i = 0;
  while (i < last - 1 && (cum[i + 1] ?? 0) < clamped) i += 1;
  const startKm = cum[i] ?? 0;
  const endKm = cum[i + 1] ?? startKm;
  const span = endKm - startKm;
  const t = span > 0 ? (clamped - startKm) / span : 0;
  const [lon0, lat0] = geometry[i];
  const [lon1, lat1] = geometry[i + 1];
  return {
    lat: lat0 + (lat1 - lat0) * t,
    lon: lon0 + (lon1 - lon0) * t,
    geomIndex: i + t,
  };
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

function emptySegment(p: Pick<RoutePoint, "km" | "lat" | "lon" | "geomIndex">): SegmentForecast {
  return {
    km: p.km,
    lat: p.lat,
    lon: p.lon,
    geomIndex: p.geomIndex,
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

function sameRoute(cached: RouteIntel, origin: LatLon, destination: LatLon): boolean {
  const near = (a: number, b: number) => Math.abs(a - b) < 0.001;
  return near(cached.origin.lat, origin.lat) && near(cached.origin.lon, origin.lon) && near(cached.destination.lat, destination.lat) && near(cached.destination.lon, destination.lon);
}

function sameCachedRoute(a: RouteIntel, b: RouteIntel): boolean {
  if (sameRoute(a, b.origin, b.destination)) return true;
  return namesMatch(a, b.queryOrigin ?? b.origin.label, b.queryDestination ?? b.destination.label);
}

function namesMatch(cached: RouteIntel, originName?: string, destName?: string): boolean {
  if (!originName || !destName) return false;
  const originKeys = [cached.queryOrigin, cached.origin.label].filter((v): v is string => !!v).map(normalizePlace);
  const destKeys = [cached.queryDestination, cached.destination.label].filter((v): v is string => !!v).map(normalizePlace);
  return originKeys.includes(normalizePlace(originName)) && destKeys.includes(normalizePlace(destName));
}

function normalizePlace(name: string): string {
  return name.trim().toLowerCase().split(",")[0]?.replace(/\s+/g, " ") ?? "";
}

function findCachedRoute(lookup: CacheLookup): RouteIntel | null {
  const now = lookup.now ?? Date.now();
  const offline = lookup.offline ?? isOffline();
  const store = readCacheStore();
  const hasQuery = !!(lookup.originName && lookup.destName) || !!(lookup.origin && lookup.destination);
  for (const route of store.routes) {
    if (!cacheUsable(route, now, offline)) continue;
    if (!hasQuery) return route;
    if (lookup.origin && lookup.destination && sameRoute(route, lookup.origin, lookup.destination)) return route;
    if (namesMatch(route, lookup.originName, lookup.destName)) return route;
    if (lookup.origin && lookup.destName && nearCoord(route.origin, lookup.origin) && namesMatch(route, route.queryOrigin ?? route.origin.label, lookup.destName)) {
      return route;
    }
  }
  return null;
}

function nearCoord(a: LatLon, b: LatLon): boolean {
  return Math.abs(a.lat - b.lat) < 0.05 && Math.abs(a.lon - b.lon) < 0.05;
}

function cacheUsable(intel: RouteIntel, now: number, offline: boolean): boolean {
  const age = now - intel.fetchedAt;
  if (!Number.isFinite(age) || age < 0) return false;
  if (!offline && age >= ONLINE_FRESH_MS) return false;
  if (offline && age > OFFLINE_CACHE_MS) return false;
  return hourlyCoversNow(intel, now);
}

function hourlyCoversNow(intel: RouteIntel, now = Date.now()): boolean {
  const hours = intel.segments[0]?.hours ?? [];
  return currentHourSample(hours, intel.utcOffsetSeconds ?? 0, now) != null;
}

function serveCachedRoute(cached: RouteIntel, origin?: LatLon, destination?: LatLon): RouteIntel {
  return refreshRouteNow({
    ...cached,
    origin: origin ?? cached.origin,
    destination: destination ?? cached.destination,
    geocodeNote: geocodeNoteFor(origin ?? cached.origin, destination ?? cached.destination) ?? cached.geocodeNote,
    weatherOffline: false,
    fallback: cached.fallback,
    cached: true,
  });
}

function readCacheStore(): RouteCacheStore {
  const routes: RouteIntel[] = [];
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as RouteCacheStore | RouteIntel;
      if (parsed && Array.isArray((parsed as RouteCacheStore).routes)) {
        routes.push(...(parsed as RouteCacheStore).routes.filter(isRouteIntel));
      } else if (isRouteIntel(parsed)) {
        routes.push(parsed);
      }
    }
  } catch {
    /* ignore */
  }
  if (!routes.length) {
    try {
      const legacy = localStorage.getItem(LEGACY_CACHE_KEY);
      if (legacy) {
        const parsed = JSON.parse(legacy) as RouteIntel;
        if (isRouteIntel(parsed)) routes.push(parsed);
      }
    } catch {
      /* ignore */
    }
  }
  return { routes };
}

function isRouteIntel(value: unknown): value is RouteIntel {
  if (!value || typeof value !== "object") return false;
  const intel = value as RouteIntel;
  return !!intel.origin && !!intel.destination && Array.isArray(intel.segments) && typeof intel.fetchedAt === "number";
}

function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function browserOffsetSeconds(): number {
  return -new Date().getTimezoneOffset() * 60;
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

// A forecast point usually falls between two road vertices. Rounding its
// index and replacing that vertex cuts the corner on one side of the point.
export function roadSlice(
  { geometry }: Pick<RouteIntel, "geometry">,
  a: SegmentForecast,
  b: SegmentForecast,
): [number, number][] {
  const start = roadPosition(a, geometry);
  const end = roadPosition(b, geometry);
  const line: [number, number][] = [[a.lat, a.lon]];
  for (let i = Math.floor(start) + 1; i < end; i++) {
    const [lon, lat] = geometry[i];
    line.push([lat, lon]);
  }
  line.push([b.lat, b.lon]);
  return line;
}

function roadPosition(seg: SegmentForecast, geometry: [number, number][]): number {
  const index = seg.geomIndex;
  if (typeof index === "number" && index >= 0 && index <= geometry.length - 1) {
    if (!Number.isInteger(index)) return index;
    const [x, y] = geometry[index];
    if (Math.abs(x - seg.lon) + Math.abs(y - seg.lat) < 1e-9) return index;
  }
  // Older offline routes may contain rounded indices or none at all.
  // Project their samples onto the original line without discarding the cache.
  let best = 0;
  let distance = Infinity;
  for (let i = 0; i + 1 < geometry.length; i++) {
    const [x, y] = geometry[i];
    const dx = geometry[i + 1][0] - x;
    const dy = geometry[i + 1][1] - y;
    const length2 = dx * dx + dy * dy;
    if (!length2) continue;
    const t = Math.min(1, Math.max(0, ((seg.lon - x) * dx + (seg.lat - y) * dy) / length2));
    const d = (x + dx * t - seg.lon) ** 2 + (y + dy * t - seg.lat) ** 2;
    if (d < distance) {
      best = i + t;
      distance = d;
    }
  }
  return best;
}
