import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { t } from "../i18n";
import { fetchJson } from "./net";
import type { FogReport } from "./reports";
import type { RouteIntel, SegmentForecast } from "./routeIntel";
import { formatVis } from "./planner";

export interface MapLayers {
  rain: boolean;
  fog: boolean;
  reports: boolean;
}

const TILE_HOSTS = [
  "https://tile.openstreetmap.de/{z}/{x}/{y}.png",
  "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  "https://a.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png",
];
/** Shown in the legend and fog popups so sample circles are not read as measured fog. */
const FOG_SAMPLE_NOTE = "Forecast sample (hourly model), not measured fog extent";
const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

export class WeatherMap {
  private map: L.Map | null = null;
  private baseLayer: L.TileLayer | null = null;
  private routeLayer: L.LayerGroup | null = null;
  private rainLayer: L.TileLayer | null = null;
  private fogLayer: L.LayerGroup | null = null;
  private reportLayer: L.LayerGroup | null = null;
  private markers = new Map<number, L.CircleMarker>();
  private fallback: HTMLElement | null = null;
  private host: HTMLElement;
  private tileErrors = 0;
  private tileHost = 0;
  layers: MapLayers = { rain: true, fog: true, reports: true };

  constructor(host: HTMLElement) {
    this.host = host;
  }

  async mount(): Promise<void> {
    if (this.map) {
      this.map.invalidateSize();
      return;
    }
    try {
      this.host.innerHTML = "";
      this.map = L.map(this.host, {
        zoomControl: true,
        attributionControl: true,
        preferCanvas: true,
      }).setView([20.5937, 78.9629], 5); // Neutral empty state until a route is chosen.
      this.map.createPane("baseTiles");
      const basePane = this.map.getPane("baseTiles");
      if (basePane) {
        basePane.style.zIndex = "200";
        basePane.classList.add("dark-tiles");
      }
      this.map.createPane("rainTiles");
      const rainPane = this.map.getPane("rainTiles");
      if (rainPane) rainPane.style.zIndex = "250";
      this.tileHost = 0;
      this.addBase(TILE_HOSTS[0]);
      this.routeLayer = L.layerGroup().addTo(this.map);
      this.fogLayer = L.layerGroup().addTo(this.map);
      this.reportLayer = L.layerGroup().addTo(this.map);
      this.addFogLegend();
      if (this.layers.rain) this.layers.rain = await this.enableRain();
    } catch {
      this.showFallback(t("mapOffline"));
    }
  }

  destroy(): void {
    this.map?.remove();
    this.map = null;
    this.baseLayer = null;
    this.routeLayer = null;
    this.rainLayer = null;
    this.fogLayer = null;
    this.reportLayer = null;
    this.markers.clear();
  }

  async setLayers(next: Partial<MapLayers>): Promise<MapLayers> {
    this.layers = { ...this.layers, ...next };
    if (!this.map) return this.layers;
    if (this.layers.rain) this.layers.rain = await this.enableRain();
    else this.disableRain();
    this.fogLayer?.[this.layers.fog ? "addTo" : "removeFrom"](this.map);
    this.reportLayer?.[this.layers.reports ? "addTo" : "removeFrom"](this.map);
    return this.layers;
  }

  clearRoute(): void {
    this.routeLayer?.clearLayers();
    this.fogLayer?.clearLayers();
    this.markers.clear();
  }

  drawRoute(intel: RouteIntel): void {
    if (!this.map || !this.routeLayer || !this.fogLayer) return;
    this.routeLayer.clearLayers();
    this.fogLayer.clearLayers();
    this.markers.clear();
    const latlngs = intel.geometry.map(([lon, lat]) => L.latLng(lat, lon));
    if (latlngs.length) {
      const dash = intel.fallback ? "8 8" : undefined;
      for (let i = 0; i < intel.segments.length - 1; i++) {
        const a = intel.segments[i];
        const b = intel.segments[i + 1];
        L.polyline(roadSlice(intel, a, b), {
          color: visColor(a.visibilityM),
          weight: 5,
          opacity: 0.92,
          dashArray: dash,
        }).addTo(this.routeLayer);
      }
      intel.segments.forEach((seg, i) => {
        const marker = L.circleMarker([seg.lat, seg.lon], {
          radius: 7,
          color: visColor(seg.visibilityM),
          fillColor: visColor(seg.visibilityM),
          fillOpacity: 0.95,
          weight: 2,
        });
        marker.bindPopup(popupHtml(seg, intel.fallback));
        marker.addTo(this.routeLayer!);
        this.markers.set(i, marker);
        if ((seg.visibilityM ?? 9999) < 1000) {
          // Fixed-radius marker around one hourly forecast sample point;
          // its size is not the measured extent of any fog bank.
          L.circle([seg.lat, seg.lon], {
            radius: 4500,
            color: "#ef4444",
            fillColor: "#ef4444",
            fillOpacity: 0.16,
            weight: 1,
          })
            .bindPopup(
              `<b>${t("visibilityWord")} ${formatVis(seg.visibilityM)}</b><br>${FOG_SAMPLE_NOTE}.`,
            )
            .addTo(this.fogLayer!);
        }
      });
      this.map.fitBounds(L.latLngBounds(latlngs), { padding: [24, 24] });
    }
    this.map.invalidateSize();
  }

  focusSegment(index: number): void {
    const marker = this.markers.get(index);
    if (!marker || !this.map) return;
    this.map.setView(marker.getLatLng(), Math.max(this.map.getZoom(), 10));
    marker.openPopup();
  }

  drawReports(reports: FogReport[]): void {
    if (!this.map || !this.reportLayer) return;
    this.reportLayer.clearLayers();
    reports.forEach((r) => {
      if (r.lat == null || r.lon == null) return;
      const marker = L.circleMarker([r.lat, r.lon], {
        radius: 8,
        color: "#f59e0b",
        fillColor: "#f59e0b",
        fillOpacity: 0.9,
        weight: 2,
      });
      const sev = r.severity === "haze" ? t("lightHaze") : r.severity === "zero" ? t("zeroVis") : r.severity === "rain" ? t("heavyRain") : t("denseFog");
      marker.bindPopup(
        `<b>${escapeHtml(r.place)}</b><br>${escapeHtml(sev)}${r.sample ? " · " + t("sample") : ""}<br>Personal note — saved on this device only`,
      );
      marker.addTo(this.reportLayer!);
    });
  }

  refreshText(): void {
    if (this.fallback) this.fallback.textContent = t("mapOffline");
  }

  private addFogLegend(): void {
    if (!this.map) return;
    const legend = new L.Control({ position: "bottomleft" });
    legend.onAdd = () => {
      const el = L.DomUtil.create("div", "fog-legend");
      el.innerHTML =
        "Route: <span style=\"color:#34d399\">green</span> ≥2 km, <span style=\"color:#f59e0b\">amber</span> ≥800 m, <span style=\"color:#ef4444\">red</span> &lt;800 m visibility. Red circles: " +
        FOG_SAMPLE_NOTE +
        ".";
      el.style.cssText =
        "background:rgba(10,18,28,.82);color:#e8f0f7;padding:4px 8px;border-radius:6px;font-size:11px;line-height:1.35;max-width:240px";
      return el;
    };
    legend.addTo(this.map);
  }

  private addBase(url: string): void {
    if (!this.map) return;
    if (this.baseLayer) this.map.removeLayer(this.baseLayer);
    this.tileErrors = 0;
    this.baseLayer = L.tileLayer(url, {
      attribution: OSM_ATTR,
      maxZoom: 18,
      pane: "baseTiles",
    });
    this.baseLayer.on("tileerror", () => this.onTileError());
    this.baseLayer.addTo(this.map);
  }

  private onTileError(): void {
    this.tileErrors += 1;
    if (this.tileErrors < 3) return;
    if (this.tileHost < TILE_HOSTS.length - 1) {
      this.tileHost += 1;
      this.addBase(TILE_HOSTS[this.tileHost]);
      return;
    }
    if (this.tileErrors >= 6) this.showFallback(t("mapOffline"));
  }

  private async enableRain(): Promise<boolean> {
    if (!this.map) return false;
    try {
      const json = await fetchJson<{ host?: string; radar?: { past?: { path: string }[] } }>(
        "https://api.rainviewer.com/public/weather-maps.json",
        8000,
      );
      const path = json.radar?.past?.at(-1)?.path;
      const host = json.host || "https://tilecache.rainviewer.com";
      if (!path) throw new Error("rainviewer empty");
      this.disableRain();
      this.rainLayer = L.tileLayer(`${host}${path}/256/{z}/{x}/{y}/2/1_1.png`, {
        opacity: 0.55,
        attribution: '<a href="https://www.rainviewer.com/">RainViewer</a>',
        maxNativeZoom: 7,
        maxZoom: 16,
        pane: "rainTiles",
      });
      this.rainLayer.on("tileerror", () => undefined);
      this.rainLayer.addTo(this.map);
      return true;
    } catch {
      this.disableRain();
      return false;
    }
  }

  private disableRain(): void {
    if (this.rainLayer && this.map) this.map.removeLayer(this.rainLayer);
    this.rainLayer = null;
  }

  private showFallback(msg: string): void {
    if (!this.fallback) {
      this.fallback = document.createElement("p");
      this.fallback.className = "map-fallback";
      this.host.parentElement?.appendChild(this.fallback);
    }
    this.fallback.textContent = msg;
  }
}

export function visColor(visibilityM: number | null): string {
  if (visibilityM == null) return "#8aa0b2";
  if (visibilityM >= 2000) return "#34d399";
  if (visibilityM >= 800) return "#f59e0b";
  return "#ef4444";
}

function roadSlice(intel: RouteIntel, a: SegmentForecast, b: SegmentForecast): L.LatLngExpression[] {
  const geometry = intel.geometry;
  if (geometry.length < 2) return [[a.lat, a.lon], [b.lat, b.lon]];
  const start = segmentGeomIndex(a, geometry);
  const end = segmentGeomIndex(b, geometry);
  const from = Math.min(start, end);
  const to = Math.max(start, end);
  const slice = geometry.slice(from, to + 1).map(([lon, lat]) => [lat, lon] as [number, number]);
  if (slice.length < 2) return [[a.lat, a.lon], [b.lat, b.lon]];
  slice[0] = [a.lat, a.lon];
  slice[slice.length - 1] = [b.lat, b.lon];
  return slice;
}

function segmentGeomIndex(seg: SegmentForecast, geometry: [number, number][]): number {
  if (typeof seg.geomIndex === "number" && Number.isInteger(seg.geomIndex) && seg.geomIndex >= 0 && seg.geomIndex < geometry.length) {
    return seg.geomIndex;
  }
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < geometry.length; i++) {
    const [lon, lat] = geometry[i];
    const d = (lat - seg.lat) ** 2 + (lon - seg.lon) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

function popupHtml(seg: SegmentForecast, fallback = false): string {
  // On a fallback corridor the segment km is internal sample spacing, not a
  // road position, so it is not shown.
  const heading = fallback || !Number.isFinite(seg.km) ? "Forecast sample" : `${seg.km.toFixed(1)} km`;
  return `<b>${heading}</b><br>${t("visibilityWord")} ${formatVis(seg.visibilityM)}<br>${FOG_SAMPLE_NOTE}.`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch);
}
