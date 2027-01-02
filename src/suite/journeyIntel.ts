/** Live India fog/smoke (METAR) and CPCB PM2.5 lookups for the shareable journey card. */

export const INTEL_BASE = "https://india-intel-worker.darshancalendar.workers.dev";

export interface IntelSource {
  name: string;
  url: string;
  licence: string;
  attribution: string;
}

export interface FeedEnvelope<T> {
  source: IntelSource;
  status: "ok" | "degraded" | "unconfigured" | "disabled";
  stale: boolean;
  fetchedAtIST: string;
  sourceUpdatedAtIST: string | null;
  count: number;
  note?: string;
  data: T;
}

export interface MetarItem {
  icao: string;
  iata: string;
  city: string;
  state: string;
  tempC: number | null;
  visibKm: number | null;
  wxCode: string;
  wxLabel: string;
  severity: "good" | "moderate" | "poor" | "severe";
  observedAtIST: string;
}

export interface AqiRecord {
  city: string;
  station: string;
  last_update: string;
  latitude: string;
  longitude: string;
  pollutant_id: string;
  avg_value: string;
}

export interface FirmsItem {
  lat: number;
  lon: number;
  state: string;
}

export interface FogChip {
  kind: "fog";
  city: string;
  iata: string;
  wxLabel: string;
  visibKm: number | null;
  observedAtIST: string;
  match: "city" | "nearest-airport";
  distanceKm: number | null;
}

export interface AirChip {
  kind: "air";
  city: string;
  pm25: number;
  category: string;
  stationCount: number;
  lastUpdate: string;
  match: "city" | "nearest-station";
  distanceKm: number | null;
  stationLabel: string | null;
}

export interface SmokeChip {
  kind: "smoke";
  count: number;
  radiusKm: number;
  nearestKm: number | null;
}

export interface PlaceIntel {
  fog: FogChip | null;
  air: AirChip | null;
  smoke: SmokeChip | null;
}

export interface JourneyIntelBundle {
  origin: PlaceIntel;
  destination: PlaceIntel;
  metar: FeedEnvelope<MetarItem[]> | null;
  aqi: FeedEnvelope<AqiRecord[]> | null;
  firms: FeedEnvelope<FirmsItem[]> | null;
  errors: string[];
}

/** Public airport coordinates for the 13 METAR cities published by the worker. */
export const METAR_AIRPORTS: Record<string, { lat: number; lon: number; city: string }> = {
  CCU: { lat: 22.6547, lon: 88.4467, city: "Kolkata" },
  DEL: { lat: 28.5562, lon: 77.1, city: "Delhi" },
  BOM: { lat: 19.0896, lon: 72.8656, city: "Mumbai" },
  LKO: { lat: 26.7606, lon: 80.8893, city: "Lucknow" },
  JAI: { lat: 26.8242, lon: 75.8122, city: "Jaipur" },
  IXC: { lat: 30.6735, lon: 76.7885, city: "Chandigarh" },
  TIR: { lat: 13.6325, lon: 79.5433, city: "Tirupati" },
  COK: { lat: 10.152, lon: 76.4019, city: "Kochi" },
  AMD: { lat: 23.0772, lon: 72.6347, city: "Ahmedabad" },
  HYD: { lat: 17.2403, lon: 78.4294, city: "Hyderabad" },
  MAA: { lat: 12.9941, lon: 80.1709, city: "Chennai" },
  TRV: { lat: 8.4821, lon: 76.92, city: "Thiruvananthapuram" },
  BLR: { lat: 13.1986, lon: 77.7066, city: "Bengaluru" },
};

const CITY_ALIASES: Record<string, string> = {
  bangalore: "bengaluru",
  bengaluru: "bengaluru",
  mysore: "mysuru",
  mysuru: "mysuru",
  madras: "chennai",
  chennai: "chennai",
  bombay: "mumbai",
  mumbai: "mumbai",
  calcutta: "kolkata",
  kolkata: "kolkata",
  trivandrum: "thiruvananthapuram",
  thiruvananthapuram: "thiruvananthapuram",
  "new delhi": "delhi",
  delhi: "delhi",
  pondicherry: "puducherry",
  puducherry: "puducherry",
  cochin: "kochi",
  kochi: "kochi",
  baroda: "vadodara",
  vadodara: "vadodara",
  benares: "varanasi",
  varanasi: "varanasi",
  allahabad: "prayagraj",
  prayagraj: "prayagraj",
  gurgaon: "gurugram",
  gurugram: "gurugram",
};

const METAR_NEAREST_KM = 75;
const AQI_NEAREST_KM = 40;
const FIRMS_RADIUS_KM = 40;

export function cityKey(label: string): string {
  const head = label.split(",")[0]?.trim().toLowerCase() ?? "";
  return CITY_ALIASES[head] ?? head;
}

export function haversineKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLon = toRad(bLon - aLon);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

/** CPCB PM2.5 bands as published on the worker AQI widget. Not an official AQI index. */
export function pm25Category(pm25: number): string {
  if (pm25 <= 50) return "Good";
  if (pm25 <= 100) return "Satisfactory";
  if (pm25 <= 200) return "Moderate";
  if (pm25 <= 300) return "Poor";
  if (pm25 <= 400) return "Very Poor";
  return "Severe";
}

function parseNum(value: string | number | null | undefined): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || /^na$/i.test(trimmed) || trimmed === "-") return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

export function matchMetar(
  place: { label: string; lat: number; lon: number },
  items: MetarItem[],
): FogChip | null {
  const key = cityKey(place.label);
  const byCity = items.find((item) => cityKey(item.city) === key);
  if (byCity) {
    return {
      kind: "fog",
      city: byCity.city,
      iata: byCity.iata,
      wxLabel: byCity.wxLabel,
      visibKm: byCity.visibKm,
      observedAtIST: byCity.observedAtIST,
      match: "city",
      distanceKm: null,
    };
  }
  let best: { item: MetarItem; km: number } | null = null;
  for (const item of items) {
    const airport = METAR_AIRPORTS[item.iata];
    if (!airport) continue;
    const km = haversineKm(place.lat, place.lon, airport.lat, airport.lon);
    if (km <= METAR_NEAREST_KM && (!best || km < best.km)) best = { item, km };
  }
  if (!best) return null;
  return {
    kind: "fog",
    city: best.item.city,
    iata: best.item.iata,
    wxLabel: best.item.wxLabel,
    visibKm: best.item.visibKm,
    observedAtIST: best.item.observedAtIST,
    match: "nearest-airport",
    distanceKm: Math.round(best.km),
  };
}

interface StationPm {
  station: string;
  city: string;
  lat: number;
  lon: number;
  pm25: number;
  lastUpdate: string;
}

function stationPm25(records: AqiRecord[]): StationPm[] {
  const byStation = new Map<string, StationPm>();
  for (const row of records) {
    if (row.pollutant_id !== "PM2.5") continue;
    const pm25 = parseNum(row.avg_value);
    const lat = parseNum(row.latitude);
    const lon = parseNum(row.longitude);
    if (pm25 == null || lat == null || lon == null) continue;
    byStation.set(row.station, {
      station: row.station,
      city: row.city,
      lat,
      lon,
      pm25,
      lastUpdate: row.last_update,
    });
  }
  return [...byStation.values()];
}

export function matchAirQuality(
  place: { label: string; lat: number; lon: number },
  records: AqiRecord[],
): AirChip | null {
  const stations = stationPm25(records);
  if (!stations.length) return null;
  const key = cityKey(place.label);
  const cityStations = stations.filter((s) => cityKey(s.city) === key);
  if (cityStations.length) {
    const pm25 = cityStations.reduce((sum, s) => sum + s.pm25, 0) / cityStations.length;
    const rounded = Math.round(pm25 * 10) / 10;
    return {
      kind: "air",
      city: cityStations[0].city,
      pm25: rounded,
      category: pm25Category(rounded),
      stationCount: cityStations.length,
      lastUpdate: cityStations[0].lastUpdate,
      match: "city",
      distanceKm: null,
      stationLabel: null,
    };
  }
  let best: { station: StationPm; km: number } | null = null;
  for (const station of stations) {
    const km = haversineKm(place.lat, place.lon, station.lat, station.lon);
    if (km <= AQI_NEAREST_KM && (!best || km < best.km)) best = { station, km };
  }
  if (!best) return null;
  const rounded = Math.round(best.station.pm25 * 10) / 10;
  return {
    kind: "air",
    city: best.station.city,
    pm25: rounded,
    category: pm25Category(rounded),
    stationCount: 1,
    lastUpdate: best.station.lastUpdate,
    match: "nearest-station",
    distanceKm: Math.round(best.km),
    stationLabel: best.station.station,
  };
}

export function matchNearbyFires(
  place: { lat: number; lon: number },
  items: FirmsItem[],
  radiusKm = FIRMS_RADIUS_KM,
): SmokeChip | null {
  let count = 0;
  let nearest: number | null = null;
  for (const item of items) {
    if (!Number.isFinite(item.lat) || !Number.isFinite(item.lon)) continue;
    const km = haversineKm(place.lat, place.lon, item.lat, item.lon);
    if (km <= radiusKm) {
      count += 1;
      if (nearest == null || km < nearest) nearest = km;
    }
  }
  if (!count) return null;
  return {
    kind: "smoke",
    count,
    radiusKm,
    nearestKm: nearest == null ? null : Math.round(nearest),
  };
}

export function placeIntel(
  place: { label: string; lat: number; lon: number },
  metar: MetarItem[] | null,
  aqi: AqiRecord[] | null,
  firms: FirmsItem[] | null,
): PlaceIntel {
  return {
    fog: metar ? matchMetar(place, metar) : null,
    air: aqi ? matchAirQuality(place, aqi) : null,
    smoke: firms ? matchNearbyFires(place, firms) : null,
  };
}

async function fetchFeed<T>(path: string, timeoutMs = 12000): Promise<FeedEnvelope<T>> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(`${INTEL_BASE}${path}`, { signal: ctrl.signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return (await resp.json()) as FeedEnvelope<T>;
  } finally {
    clearTimeout(timer);
  }
}

export async function loadJourneyIntel(
  origin: { label: string; lat: number; lon: number },
  destination: { label: string; lat: number; lon: number },
): Promise<JourneyIntelBundle> {
  const errors: string[] = [];
  const [metar, aqi, firms] = await Promise.all([
    fetchFeed<MetarItem[]>("/v1/public/metar").catch((err: unknown) => {
      errors.push(err instanceof Error ? `Fog/smoke feed: ${err.message}` : "Fog/smoke feed unavailable");
      return null;
    }),
    fetchFeed<AqiRecord[]>("/v1/public/aqi").catch((err: unknown) => {
      errors.push(err instanceof Error ? `Air-quality feed: ${err.message}` : "Air-quality feed unavailable");
      return null;
    }),
    fetchFeed<FirmsItem[]>("/v1/public/firms").catch((err: unknown) => {
      errors.push(err instanceof Error ? `Fire feed: ${err.message}` : "Fire feed unavailable");
      return null;
    }),
  ]);
  const usable = <T>(feed: FeedEnvelope<T> | null): T | null => {
    if (!feed || feed.status === "unconfigured" || feed.status === "disabled") return null;
    return feed.data;
  };
  return {
    origin: placeIntel(origin, usable(metar), usable(aqi), usable(firms)),
    destination: placeIntel(destination, usable(metar), usable(aqi), usable(firms)),
    metar,
    aqi,
    firms,
    errors,
  };
}

export function fogChipText(chip: FogChip): string {
  const vis = chip.visibKm != null && Number.isFinite(chip.visibKm) ? `${chip.visibKm} km` : null;
  const near = chip.match === "nearest-airport" && chip.distanceKm != null ? ` · ${chip.iata} ${chip.distanceKm} km` : ` · ${chip.iata}`;
  return vis ? `${chip.wxLabel} ${vis}${near}` : `${chip.wxLabel}${near}`;
}

export function airChipText(chip: AirChip): string {
  const near =
    chip.match === "nearest-station" && chip.distanceKm != null
      ? ` · ${chip.city} ${chip.distanceKm} km`
      : "";
  return `PM2.5 ${chip.pm25} · ${chip.category}${near}`;
}

export function smokeChipText(chip: SmokeChip): string {
  return `${chip.count} fire detection${chip.count === 1 ? "" : "s"} within ${chip.radiusKm} km`;
}
