import { t } from "../i18n";
import { fetchJson } from "../suite/net";

export interface GeoFix {
  lat: number;
  lon: number;
  heading: number | null;
  speedKmh: number | null;
  at: number;
}

export interface RouteForecastReading {
  label: string;
  clearKm: number | null;
  status: "demo" | "live" | "heading" | "offline" | "idle" | "loading";
  samples: { km: number; visibilityM: number | null; weatherCode: number | null }[];
}

const AHEAD_KM = [2, 5, 10, 20, 35, 50];
const CLEAR_M = 1000;
const REFRESH_MS = 4 * 60 * 1000;
const MOVE_KM = 2;

interface Cache {
  at: number;
  lat: number;
  lon: number;
  heading: number | null;
  reading: RouteForecastReading;
}

export class RouteForecast {
  enabled = false;
  reading: RouteForecastReading = idleReading();
  private cache: Cache | null = null;
  private generation = 0;
  private inflight = false;
  private demoKm = 8.4;
  private demoHoldUntil = 0;
  private lastDemoAt = 0;

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) {
      this.generation++;
      this.cache = null;
      this.reading = idleReading();
      this.inflight = false;
    }
  }

  resetDemo(): void {
    this.demoKm = 8.4;
    this.demoHoldUntil = 0;
    this.lastDemoAt = 0;
    this.reading = demoReading(this.demoKm);
  }

  tickDemo(now: number, speedKmh: number | null): RouteForecastReading {
    if (!this.lastDemoAt) this.lastDemoAt = now;
    const dt = Math.min(1.5, (now - this.lastDemoAt) / 1000);
    this.lastDemoAt = now;
    if (this.demoHoldUntil && now < this.demoHoldUntil) {
      this.reading = { label: t("clearAhead"), clearKm: 0, status: "demo", samples: [] };
      return this.reading;
    }
    if (this.demoHoldUntil && now >= this.demoHoldUntil) {
      this.demoKm = 8.4;
      this.demoHoldUntil = 0;
    }
    const pace = Math.max(28, speedKmh ?? 42);
    this.demoKm = Math.max(0, this.demoKm - (pace / 3600) * dt * 16);
    if (this.demoKm <= 0.15) {
      this.demoHoldUntil = now + 3500;
      this.reading = { label: t("clearAhead"), clearKm: 0, status: "demo", samples: [] };
      return this.reading;
    }
    this.reading = demoReading(this.demoKm);
    return this.reading;
  }

  async updateLive(fix: GeoFix | null, now: number): Promise<RouteForecastReading> {
    if (!this.enabled) {
      this.reading = idleReading();
      return this.reading;
    }
    if (!fix || now - fix.at > 15000) {
      this.generation++;
      this.inflight = false;
      this.cache = null;
      this.reading = {
        label: t("waitGps"),
        clearKm: null,
        status: "loading",
        samples: [],
      };
      return this.reading;
    }
    if (this.cache && !needsRefresh(this.cache, fix, now)) {
      this.reading = this.cache.reading;
      return this.reading;
    }
    if (this.inflight) return this.reading;
    const generation = this.generation;
    this.inflight = true;
    this.reading = {
      label: t("checkingRoute"),
      clearKm: null,
      status: "loading",
      samples: [],
    };
    try {
      const reading = await fetchRoute(fix);
      if (generation !== this.generation) return this.reading;
      this.cache = { at: now, lat: fix.lat, lon: fix.lon, heading: fix.heading, reading };
      this.reading = reading;
    } catch {
      if (generation !== this.generation) return this.reading;
      if (this.cache && !needsRefresh(this.cache, fix, Date.now())) {
        this.reading = {
          ...this.cache.reading,
          label: `${this.cache.reading.label} · ${t("cached")}`,
          status: "offline",
        };
      } else {
        this.reading = {
          label: t("routeOffline"),
          clearKm: null,
          status: "offline",
          samples: [],
        };
      }
    } finally {
      if (generation === this.generation) this.inflight = false;
    }
    return this.reading;
  }
}

function idleReading(): RouteForecastReading {
  return { label: "", clearKm: null, status: "idle", samples: [] };
}

function demoReading(km: number): RouteForecastReading {
  return {
    label: t("clearInKm", { km: km.toFixed(1) }),
    clearKm: km,
    status: "demo",
    samples: [],
  };
}

function needsRefresh(cache: Cache, fix: GeoFix, now: number): boolean {
  if (now - cache.at > REFRESH_MS) return true;
  if (haversineKm(cache.lat, cache.lon, fix.lat, fix.lon) >= MOVE_KM) return true;
  if (cache.heading == null && fix.heading != null) return true;
  if (cache.heading != null && fix.heading != null && headingDelta(cache.heading, fix.heading) > 28) return true;
  return false;
}

async function fetchRoute(fix: GeoFix): Promise<RouteForecastReading> {
  const headingLocked = fix.heading != null && Number.isFinite(fix.heading);
  const points = headingLocked ? aheadPoints(fix) : radiusPoints(fix);
  const lats = points.map((p) => coarse(p.lat)).join(",");
  const lons = points.map((p) => coarse(p.lon)).join(",");
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}` +
    `&current=visibility,weather_code`;
  const json = await fetchJson<unknown>(url);
  const rows = Array.isArray(json) ? json : [json];
  const samples = points.map((p, i) => {
    const row = rows[i] as { current?: { visibility?: number | null; weather_code?: number | null } } | undefined;
    const visibilityM = numOrNull(row?.current?.visibility);
    const weatherCode = numOrNull(row?.current?.weather_code);
    return {
      km: p.km,
      visibilityM,
      weatherCode,
    };
  });
  if (!headingLocked) {
    return {
      label: t("lockHeading"),
      clearKm: null,
      status: "heading",
      samples,
    };
  }
  return summarize(samples);
}

function summarize(
  samples: { km: number; visibilityM: number | null; weatherCode: number | null }[],
): RouteForecastReading {
  const usable = samples.filter((s) => s.visibilityM != null) as { km: number; visibilityM: number }[];
  if (!usable.length || usable.length !== samples.length) {
    return { label: t("routeOffline"), clearKm: null, status: "offline", samples };
  }
  if (usable[0].visibilityM >= CLEAR_M) {
    return { label: t("clearAhead"), clearKm: 0, status: "live", samples };
  }
  for (let i = 1; i < usable.length; i++) {
    if (usable[i].visibilityM >= CLEAR_M) {
      const prev = usable[i - 1];
      const cur = usable[i];
      const span = Math.max(1, cur.visibilityM - prev.visibilityM);
      const frac = clamp((CLEAR_M - prev.visibilityM) / span, 0, 1);
      const km = prev.km + (cur.km - prev.km) * frac;
      const shown = km < 10 ? km.toFixed(1) : String(Math.round(km));
      return {
        label: t("clearInKm", { km: shown }),
        clearKm: km,
        status: "live",
        samples,
      };
    }
  }
  return { label: t("fogFar"), clearKm: null, status: "live", samples };
}

function aheadPoints(fix: GeoFix): { lat: number; lon: number; km: number }[] {
  const heading = fix.heading ?? 0;
  return [
    { lat: fix.lat, lon: fix.lon, km: 0 },
    ...AHEAD_KM.map((km) => ({ ...destination(fix.lat, fix.lon, heading, km), km })),
  ];
}

function radiusPoints(fix: GeoFix): { lat: number; lon: number; km: number }[] {
  const radii = [3, 5, 8];
  const bearings = [0, 120, 240];
  const out = [{ lat: fix.lat, lon: fix.lon, km: 0 }];
  for (let i = 0; i < 3; i++) {
    out.push({ ...destination(fix.lat, fix.lon, bearings[i], radii[i]), km: radii[i] });
  }
  out.push({ ...destination(fix.lat, fix.lon, 60, 4), km: 4 });
  out.push({ ...destination(fix.lat, fix.lon, 180, 6), km: 6 });
  return out;
}


function destination(lat: number, lon: number, bearingDeg: number, distKm: number): { lat: number; lon: number } {
  const R = 6371;
  const br = (bearingDeg * Math.PI) / 180;
  const lat1 = (lat * Math.PI) / 180;
  const lon1 = (lon * Math.PI) / 180;
  const ang = distKm / R;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(ang) + Math.cos(lat1) * Math.sin(ang) * Math.cos(br));
  const lon2 =
    lon1 +
    Math.atan2(Math.sin(br) * Math.sin(ang) * Math.cos(lat1), Math.cos(ang) - Math.sin(lat1) * Math.sin(lat2));
  return { lat: (lat2 * 180) / Math.PI, lon: (((lon2 * 180) / Math.PI + 540) % 360) - 180 };
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δλ = ((lon2 - lon1) * Math.PI) / 180;
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function headingDelta(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

function coarse(v: number): string {
  return (Math.round(v * 100) / 100).toFixed(2);
}

function numOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
