import { applyI18n, t } from "../i18n";
import { fogSoonPhrase, routeAheadPhrase, type VoiceCopilot } from "../intel/voice";
import { promptInstall, watchInstall } from "./install";
import type { WeatherMap } from "./map";
import { compareDepartures, DEFAULT_DEPARTURES, fogWord, formatVis, type DepartureHour } from "./planner";
import { predictFog } from "./predict";
import { addReport, confirmReport, expiryClock, loadReports, type FogReport, type ReportSeverity } from "./reports";
import { buildRouteIntel, loadRouteCache, refreshRouteNow, ROUTE_PRESETS, type LatLon, type RouteIntel } from "./routeIntel";

export type AppView = "cockpit" | "route" | "planner" | "reports";

export interface SuiteHooks {
  voice: VoiceCopilot;
  toast: (msg: string) => void;
  isDemo: () => boolean;
  openInfo: () => void;
  enterCockpitHome: () => void;
}

export class SuiteController {
  view: AppView = "cockpit";
  intel: RouteIntel | null = loadRouteCache();
  private map: WeatherMap | null = null;
  private hooks: SuiteHooks;
  private departures: DepartureHour[] = DEFAULT_DEPARTURES.map((d) => ({ ...d }));
  private loading = false;
  private forecastId = 0;
  private failed = false;
  private lastMinute = -1;
  private lastSpokenKm: number | null = null;
  private lastFogLabel = "";

  constructor(hooks: SuiteHooks) {
    this.hooks = hooks;
  }

  boot(): void {
    watchInstall();
    applyI18n();
    this.bindChrome();
    this.bindRoute();
    this.bindPlanner();
    this.bindReports();
    this.renderReports();
    this.syncOnline();
    window.addEventListener("online", () => this.syncOnline());
    window.addEventListener("offline", () => this.syncOnline());
    window.setInterval(() => {
      const minute = Math.floor(Date.now() / 60000);
      if (this.intel && minute !== this.lastMinute) {
        this.lastMinute = minute;
        const previous = this.intel;
        this.intel = refreshRouteNow(previous);
        if (previous.weatherOffline !== this.intel.weatherOffline || previous.segments.some((s,i) => s.visibilityM !== this.intel?.segments[i]?.visibilityM)) this.map?.drawRoute(this.intel);
        this.paintFogCard();
        if (this.view === "planner") this.paintPlanner();
        if (this.view === "route") this.paintRoute(this.intel);
      }
      this.tickReportExpiry();
    }, 1000);
    if (this.intel) {
      this.paintRoute(this.intel);
      const origin = document.getElementById("originInput") as HTMLInputElement;
      const dest = document.getElementById("destInput") as HTMLInputElement;
      origin.value = this.intel.origin.label;
      dest.value = this.intel.destination.label;
    }
    this.paintFogCard();
    this.setView("cockpit");
  }

  setView(view: AppView): void {
    this.view = view;
    document.body.dataset.view = view;
    document.getElementById("view-route")?.classList.toggle("hidden", view !== "route");
    document.getElementById("view-planner")?.classList.toggle("hidden", view !== "planner");
    document.getElementById("view-reports")?.classList.toggle("hidden", view !== "reports");
    document.querySelectorAll<HTMLButtonElement>("button[data-view]").forEach((b) => {
      b.classList.toggle("on", b.dataset.view === view);
    });
    const landing = document.getElementById("landing");
    const app = document.getElementById("app");
    const cockpitLive = view === "cockpit" && !!app && !app.classList.contains("hidden");
    document.body.classList.toggle("suite-open", view !== "cockpit");
    document.body.classList.toggle("cockpit-live", cockpitLive);
    if (view !== "cockpit") {
      landing?.classList.add("hidden");
      app?.classList.add("hidden");
    } else if (app && !app.classList.contains("hidden")) {
      landing?.classList.add("hidden");
    } else {
      landing?.classList.remove("hidden");
    }
    if (view === "route") {
      void this.ensureMap();
      if (!this.intel && !this.loading && !this.failed) void this.runForecast("Ambur", "Bengaluru");
    }
    if (view === "planner") {
      if (!this.intel && !this.loading && !this.failed) void this.runForecast("Ambur", "Bengaluru").then(() => this.paintPlanner());
      else this.paintPlanner();
    }
    if (view === "reports") this.renderReports();
    this.paintFogCard();
  }

  onCockpitEnter(): void {
    document.getElementById("app")?.classList.remove("hidden");
    document.getElementById("landing")?.classList.add("hidden");
    this.setView("cockpit");
    document.getElementById("cockpitFog")?.classList.remove("hidden");
    document.getElementById("cockpitNextClear")?.classList.remove("hidden");
    if (this.intel) this.paintRoute(this.intel);
    this.paintFogCard();
  }

  onHome(): void {
    document.body.classList.remove("cockpit-live");
    document.getElementById("cockpitFog")?.classList.add("hidden");
    document.getElementById("cockpitNextClear")?.classList.add("hidden");
    this.setView("cockpit");
  }

  tickDemo(): void {
    if (this.hooks.isDemo()) this.paintFogCard();
  }

  nextClearLabel(): string {
    if (!this.intel) return "";
    return this.intel.nextClearLabel;
  }

  private bindChrome(): void {
    document.getElementById("btnInstall")?.addEventListener("click", () => void this.install());
    document.getElementById("btnIosGuideClose")?.addEventListener("click", () => {
      document.getElementById("iosGuide")?.classList.add("hidden");
      document.body.classList.remove("guide-open");
    });
    document.getElementById("btnInfoChrome")?.addEventListener("click", () => this.hooks.openInfo());
    document.getElementById("btnViews")?.addEventListener("click", () => this.setView("route"));
    document.querySelectorAll<HTMLButtonElement>("button[data-view]").forEach((b) => {
      b.addEventListener("click", () => {
        const view = b.dataset.view as AppView;
        if (view === "cockpit") this.hooks.enterCockpitHome();
        else this.setView(view);
      });
    });
  }

  private async install(): Promise<void> {
    const result = await promptInstall();
    const guide = document.getElementById("iosGuide");
    if (result === "prompted") {
      guide?.classList.add("hidden");
      document.body.classList.remove("guide-open");
      return;
    }
    if (result === "ios") {
      const copy = guide?.querySelector("p");
      if (copy) copy.textContent = t("iosInstall");
      guide?.classList.remove("hidden");
      document.body.classList.add("guide-open");
      return;
    }
    this.hooks.toast(t(result === "android" ? "androidInstall" : "manualInstall"));
  }

  private bindRoute(): void {
    document.getElementById("btnForecast")?.addEventListener("click", () => {
      const origin = (document.getElementById("originInput") as HTMLInputElement | null)?.value || "Ambur";
      const dest = (document.getElementById("destInput") as HTMLInputElement | null)?.value || "Bengaluru";
      void this.runForecast(origin, dest);
    });
    document.getElementById("btnGpsOrigin")?.addEventListener("click", () => this.useGpsOrigin());
    const presets = document.getElementById("routePresets");
    if (presets) {
      presets.innerHTML = "";
      ROUTE_PRESETS.forEach((p) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "chip";
        b.dataset.testid = "preset-" + p.id;
        b.textContent = `${p.origin} → ${p.destination}`;
        b.addEventListener("click", () => {
          const o = document.getElementById("originInput") as HTMLInputElement | null;
          const d = document.getElementById("destInput") as HTMLInputElement | null;
          if (o) o.value = p.origin;
          if (d) d.value = p.destination;
          void this.runForecast(p.origin, p.destination);
        });
        presets.appendChild(b);
      });
    }
    document.getElementById("togRain")?.addEventListener("click", () => void this.toggleLayer("rain"));
    document.getElementById("togFog")?.addEventListener("click", () => void this.toggleLayer("fog"));
    document.getElementById("togReports")?.addEventListener("click", () => void this.toggleLayer("reports"));
    document.getElementById("segmentList")?.addEventListener("click", (e) => {
      const item = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-km]");
      if (!item) return;
      const km = Number(item.dataset.km);
      if (Number.isFinite(km)) this.map?.focusSegment(km);
    });
  }

  private bindPlanner(): void {
    document.getElementById("btnPlan")?.addEventListener("click", () => {
      this.readDepartureInputs();
      this.paintPlanner();
    });
  }

  private bindReports(): void {
    document.getElementById("reportForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      this.submitReport();
    });
    document.getElementById("btnReportGps")?.addEventListener("click", () => this.fillReportGps());
  }

  private async runForecast(origin: string, dest: string, originFix?: LatLon): Promise<void> {
    const id = ++this.forecastId;
    this.loading = true;
    this.failed = false;
    this.intel = null;
    this.map?.clearRoute();
    for (const key of ["segmentList", "nextClear", "cockpitNextClear"]) document.getElementById(key)?.replaceChildren();
    this.paintPlanner();
    this.paintFogCard();
    const status = document.getElementById("routeStatus");
    if (status) status.textContent = t("loadingRoute");
    try {
      const result = await buildRouteIntel(origin, dest, originFix, () => id === this.forecastId);
      if (id !== this.forecastId) return;
      this.intel = result;
      this.paintRoute(result);
      this.paintFogCard();
      if (!result.weatherOffline && !result.fallback) this.announceRoute(result);
      this.map?.drawRoute(result);
    } catch (err) {
      if (id !== this.forecastId) return;
      this.failed = true;
      if (status) status.textContent = err instanceof Error ? err.message : String(err);
    } finally {
      if (id === this.forecastId) {
        this.loading = false;
        this.paintPlanner();
      }
    }
  }

  private paintRoute(intel: RouteIntel): void {
    const status = document.getElementById("routeStatus");
    if (status) {
      status.textContent = `${intel.origin.label} → ${intel.destination.label} · ${intel.weatherOffline ? "Offline · " : ""}${new Date(intel.fetchedAt).toLocaleTimeString()} · ${intel.distanceKm.toFixed(0)} km · ${Math.round(intel.durationMin)} min${intel.fallback ? " · " + t("routeFallback") : ""}`;
    }
    const next = document.getElementById("nextClear");
    if (intel.weatherOffline || intel.fallback) intel.nextClearLabel = "Unavailable";
    if (next) next.textContent = `${t("nextClear")}: ${intel.nextClearLabel}`;
    const list = document.getElementById("segmentList");
    if (list) {
      list.innerHTML = intel.segments
        .map((s) => {
          const vis = formatVis(s.visibilityM);
          const fog = (s.visibilityM ?? 9999) < 1000 ? " fog" : "";
          return `<li class="seg${fog}" data-km="${s.km}" data-testid="segment-${Math.round(s.km)}" role="button" tabindex="0"><b>${s.km.toFixed(0)} km</b><span>${vis}</span></li>`;
        })
        .join("");
    }
    const cockpitNext = document.getElementById("cockpitNextClear");
    if (cockpitNext) cockpitNext.textContent = this.hooks.isDemo() ? "" : intel.origin.label + " → " + intel.destination.label + " · " + intel.nextClearLabel;
  }

  private paintFogCard(): void {
    const demo = this.view === "cockpit" && this.hooks.isDemo();
    const pred = predictFog(this.intel, demo);
    document.querySelectorAll("[data-fog-card]").forEach((el) => {
      el.textContent = pred.label;
    });
    if (pred.label !== this.lastFogLabel) {
      this.lastFogLabel = pred.label;
      if (!demo && pred.kind === "deteriorate" && this.hooks.voice.enabled) this.hooks.voice.speak(fogSoonPhrase());
    }
  }

  private paintPlanner(): void {
    const host = document.getElementById("plannerCards");
    if (!host) return;
    if (!this.intel) {
      host.textContent = this.loading ? t("loadingRoute") : "Choose a route and retry the forecast.";
      return;
    }
    const plans = compareDepartures(this.intel, this.departures);
    if (this.intel.weatherOffline || this.intel.fallback || plans.some(p => p.worstVisM == null)) {
      host.textContent = "No recommendation. Refresh Route for road directions and complete hourly weather.";
      return;
    }
    host.innerHTML = plans
      .map(
        (p) => `<article class="plan-card${p.best ? " best" : ""}" data-testid="plan-${p.hour}">
          <h3>${p.label}${p.best ? ` · ${t("bestWindow")}` : ""}</h3>
          <p>${t("worstVis")}: <b>${formatVis(p.worstVisM)}</b></p>
          <p>${t("fogRisk")}: <b>${p.fogRisk}%</b></p>
          <p>${t("rainChance")}: <b>${p.rainChance}%</b></p>
          <ol>${p.segments.map((s) => `<li>${s.km.toFixed(0)} km · ${formatVis(s.visibilityM)}${s.foggy ? " · " + fogWord() : ""}</li>`).join("")}</ol>
        </article>`,
      )
      .join("");
    const summary = document.createElement("p");
    summary.className = "fine";
    summary.textContent = this.intel.origin.label + " → " + this.intel.destination.label + " · " + this.intel.timezone + " · month-day";
    host.prepend(summary);
  }

  private tickReportExpiry(): void {
    const host = document.getElementById("reportList");
    if (!host) return;
    const reports = loadReports();
    const cards = host.querySelectorAll(".report-card");
    if (cards.length !== reports.length) {
      this.renderReports();
      return;
    }
    reports.forEach((r) => {
      const line = host.querySelector(`[data-testid="report-${CSS.escape(r.id)}"] [data-expiry]`);
      if (line) line.textContent = `${t("expiresIn")} ${expiryClock(r)} · ${r.confirms}`;
    });
  }

  private renderReports(): void {
    const host = document.getElementById("reportList");
    if (!host) return;
    const reports = loadReports();
    host.innerHTML = reports.map((r) => reportCard(r)).join("") || `<p class="fine">${t("noReports")}</p>`;
    host.querySelectorAll<HTMLButtonElement>("[data-confirm]").forEach((b) => {
      b.addEventListener("click", () => {
        confirmReport(b.dataset.confirm || "");
        this.renderReports();
        this.map?.drawReports(loadReports());
      });
    });
    this.map?.drawReports(reports);
  }

  private submitReport(): void {
    const place = (document.getElementById("reportPlace") as HTMLInputElement | null)?.value || "";
    const note = (document.getElementById("reportNote") as HTMLInputElement | null)?.value || "";
    const severity = ((document.getElementById("reportSeverity") as HTMLSelectElement | null)?.value || "fog") as ReportSeverity;
    const ttl = Number((document.getElementById("reportTtl") as HTMLSelectElement | null)?.value || 60);
    const latRaw = (document.getElementById("reportLat") as HTMLInputElement | null)?.value;
    const lonRaw = (document.getElementById("reportLon") as HTMLInputElement | null)?.value;
    addReport({
      place: place.trim() || t("unnamed"),
      note,
      severity,
      ttlMin: ttl,
      lat: latRaw ? Number(latRaw) : null,
      lon: lonRaw ? Number(lonRaw) : null,
    });
    this.renderReports();
    this.hooks.toast(t("submitReport"));
  }

  private fillReportGps(): void {
    if (!navigator.geolocation) {
      this.hooks.toast(t("gpsUnavailable"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = document.getElementById("reportLat") as HTMLInputElement | null;
        const lon = document.getElementById("reportLon") as HTMLInputElement | null;
        const place = document.getElementById("reportPlace") as HTMLInputElement | null;
        if (lat) lat.value = pos.coords.latitude.toFixed(4);
        if (lon) lon.value = pos.coords.longitude.toFixed(4);
        if (place && !place.value) place.value = `${pos.coords.latitude.toFixed(3)}, ${pos.coords.longitude.toFixed(3)}`;
      },
      () => this.hooks.toast(t("gpsUnavailable")),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 30000 },
    );
  }

  private useGpsOrigin(): void {
    if (!navigator.geolocation) {
      this.hooks.toast(t("gpsUnavailable"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        // Round to ~1 km before it leaves the device (routing + weather services).
        const origin: LatLon = {
          lat: Math.round(pos.coords.latitude * 100) / 100,
          lon: Math.round(pos.coords.longitude * 100) / 100,
          label: t("myGps"),
        };
        const dest = (document.getElementById("destInput") as HTMLInputElement | null)?.value || "Bengaluru";
        void this.runForecast("GPS", dest, origin);
      },
      () => this.hooks.toast(t("gpsUnavailable")),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 15000 },
    );
  }

  private async ensureMap(): Promise<void> {
    const host = document.getElementById("weatherMap");
    if (!host) return;
    if (!this.map) {
      // Leaflet (~150 kB) loads only when a map is actually needed.
      const module = await import("./map").catch(() => null);
      if (!module) {
        host.textContent = t("mapOffline");
        return;
      }
      const { WeatherMap } = module;
      if (!this.map) this.map = new WeatherMap(host);
    }
    await this.map.mount();
    if (this.intel) this.map.drawRoute(this.intel);
    this.map.drawReports(loadReports());
  }

  private async toggleLayer(key: "rain" | "fog" | "reports"): Promise<void> {
    if (!this.map) await this.ensureMap();
    if (!this.map) return;
    const next = !this.map.layers[key];
    await this.map.setLayers({ [key]: next });
    document.getElementById(key === "rain" ? "togRain" : key === "fog" ? "togFog" : "togReports")?.classList.toggle("on", next);
  }

  private readDepartureInputs(): void {
    const ids = ["depA", "depB", "depC"];
    this.departures = ids.map((id, i) => {
      const raw = (document.getElementById(id) as HTMLInputElement | null)?.value || "";
      const [h, m] = raw.split(":").map((n) => Number(n));
      if (Number.isFinite(h)) return { hour: h, minute: Number.isFinite(m) ? m : 0 };
      return { ...DEFAULT_DEPARTURES[i] };
    });
  }

  private announceRoute(intel: RouteIntel): void {
    const fog = intel.segments.find((s) => (s.visibilityM ?? 9999) < 1000);
    if (!fog) return;
    if (this.lastSpokenKm != null && Math.abs(this.lastSpokenKm - fog.km) < 1) return;
    this.lastSpokenKm = fog.km;
    this.hooks.voice.speak(routeAheadPhrase(Math.max(1, fog.km)));
  }

  private syncOnline(): void {
    const el = document.getElementById("netStatus");
    if (!el) return;
    const online = navigator.onLine;
    el.textContent = online ? t("online") : t("offline");
    el.classList.toggle("offline", !online);
  }
}

function reportCard(r: FogReport): string {
  const sev =
    r.severity === "haze" ? t("lightHaze") : r.severity === "zero" ? t("zeroVis") : r.severity === "rain" ? t("heavyRain") : t("denseFog");
  const note = r.sample ? sampleNote(r) : r.note;
  return `<article class="report-card" data-testid="report-${r.id}">
    <header><b>${escapeHtml(r.place)}</b>${r.sample ? `<span class="sample">${t("sample")}</span>` : ""}</header>
    <p>${escapeHtml(sev)}${note ? " · " + escapeHtml(note) : ""}</p>
    <p class="fine" data-expiry="${r.expiresAt}">${t("expiresIn")} ${expiryClock(r)} · ${r.confirms}</p>
    <button type="button" class="chip" data-confirm="${r.id}" data-testid="confirm-${r.id}">${t("stillFoggy")}</button>
  </article>`;
}

function sampleNote(r: FogReport): string {
  if (r.id.includes("Ambur")) return t("sampleNoteFog");
  if (r.id.includes("Shoolagiri")) return t("sampleNoteHaze");
  if (r.id.includes("Yamuna")) return t("sampleNoteRain");
  return r.note;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch);
}
