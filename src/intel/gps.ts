import { bearingDeg, haversineKm, type GeoFix } from "./route";

export class SpeedSensor {
  speedKmh: number | null = null;
  source: "gps" | "demo" | "none" = "none";
  fix: GeoFix | null = null;
  private watchId: number | null = null;
  private demoBase = 42;
  private lastLat: number | null = null;
  private lastLon: number | null = null;
  private heading: number | null = null;

  private generation = 0;

  expire(): void {
    if (this.fix && Date.now() - this.fix.at > 15000) this.invalidate();
  }

  private invalidate(): void {
    this.speedKmh = null;
    this.source = "none";
    this.fix = null;
    this.lastLat = this.lastLon = this.heading = null;
  }

  startGps(): void {
    if (this.watchId != null) return;
    if (!navigator.geolocation) return;
    const generation = ++this.generation;
    this.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (generation !== this.generation) return;
        this.speedKmh = null;
        this.heading = null;
        const mps = pos.coords.speed;
        if (typeof mps === "number" && Number.isFinite(mps) && mps >= 0) {
          this.speedKmh = Math.round(mps * 3.6);
          this.source = "gps";
        }
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        const reported = pos.coords.heading;
        if (typeof reported === "number" && Number.isFinite(reported) && reported >= 0) {
          this.heading = reported;
        } else if (this.lastLat != null && this.lastLon != null) {
          const moved = haversineKm(this.lastLat, this.lastLon, lat, lon);
          if (moved >= 0.025) this.heading = bearingDeg(this.lastLat, this.lastLon, lat, lon);
        }
        this.lastLat = lat;
        this.lastLon = lon;
        this.fix = {
          lat,
          lon,
          heading: this.heading,
          speedKmh: this.speedKmh,
          at: pos.timestamp,
        };
        if (this.source === "none") this.source = "gps";
      },
      (err) => {
        if (generation !== this.generation) return;
        this.invalidate();
        if (err.code === 1) this.stopGps();
      },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 },
    );
  }

  setDemo(scene: string, t: number): void {
    this.stopGps();
    const base = scene === "night" ? 38 : scene === "rain" ? 34 : scene === "mountain" ? 44 : 48;
    this.demoBase = base;
    this.speedKmh = Math.round(base + Math.sin(t * 0.35) * 3);
    this.source = "demo";
    this.fix = null;
  }

  tickDemo(t: number): void {
    if (this.source !== "demo") return;
    this.speedKmh = Math.round(this.demoBase + Math.sin(t * 0.35) * 3);
  }

  clear(): void {
    this.stopGps();
    this.speedKmh = null;
    this.source = "none";
    this.fix = null;
    this.lastLat = null;
    this.lastLon = null;
    this.heading = null;
  }

  stopGps(): void {
    this.generation++;
    if (this.watchId != null && navigator.geolocation) {
      navigator.geolocation.clearWatch(this.watchId);
    }
    this.watchId = null;
  }
}
