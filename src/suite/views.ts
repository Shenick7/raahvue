import { applyI18n, t } from "../i18n";
import { fogSoonPhrase, routeAheadPhrase, type VoiceCopilot } from "../intel/voice";
import { promptInstall, watchInstall } from "./install";
import type { WeatherMap } from "./map";
import { compareDepartures, DEFAULT_DEPARTURES, fogWord, formatVis, type DepartureHour } from "./planner";
import { predictFog } from "./predict";
import { addReport, expiryClock, loadReports, type FogReport, type ReportSeverity } from "./reports";
import { buildRouteIntel, loadRouteCache, refreshRouteNow, ROUTE_PRESETS, type LatLon, type RouteIntel } from "./routeIntel";

export type AppView = "cockpit" | "route" | "planner" | "reports";

export interface SuiteHooks {
  voice: VoiceCopilot;
  toast: (msg: string) => void;
  isDemo: () => boolean;
  openInfo: () => void;
  enterCockpitHome: () => void;
  closeSheets: () => void;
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
    } else {
      this.paintEmptyRoute(true);
    }
    this.paintFogCard();
    this.setView("cockpit");
  }

  setView(view: AppView): void {
    this.hooks.closeSheets();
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
      // No default route: opening Route must not silently forecast
      // Ambur -> Bengaluru (or anywhere). Wait for the user to choose.
      if (!this.intel && !this.loading && !this.failed) this.paintEmptyRoute();
    }
    if (view === "planner") {
      this.paintPlanner();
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
    if (this.intel.weatherOffline || this.intel.fallback) return "Unavailable";
    return this.intel.nextClearLabel;
  }

  currentVisibilityM(): number | null {
    const vis = this.intel?.segments[0]?.visibilityM;
    return vis != null && Number.isFinite(vis) ? vis : null;
  }

  /**
   * Empty state, no forecast. At boot the inputs are blanked (overriding any
   * HTML defaults); on later visits anything the user typed is kept.
   */
  private paintEmptyRoute(clearInputs = false): void {
    const origin = document.getElementById("originInput") as HTMLInputElement | null;
    const dest = document.getElementById("destInput") as HTMLInputElement | null;
    if (clearInputs) {
      if (origin) {
        origin.value = "";
        origin.placeholder = "Enter origin";
      }
      if (dest) {
        dest.value = "";
        dest.placeholder = "Enter destination";
      }
    }
    const status = document.getElementById("routeStatus");
    if (status && !origin?.value.trim() && !dest?.value.trim()) {
      status.textContent = "Choose an origin and destination, or pick an example route below.";
    }
    const next = document.getElementById("nextClear");
    if (next) next.textContent = `${t("nextClear")}: —`;
    document.getElementById("segmentList")?.replaceChildren();
  }

  /** Returns trimmed origin/destination, or prompts and returns null. */
  private requireRouteInputs(): { origin: string; dest: string } | null {
    const originEl = document.getElementById("originInput") as HTMLInputElement | null;
    const destEl = document.getElementById("destInput") as HTMLInputElement | null;
    const origin = originEl?.value.trim() || "";
    const dest = destEl?.value.trim() || "";
    if (origin && dest) return { origin, dest };
    const msg = "Enter both origin and destination, or pick an example route.";
    const status = document.getElementById("routeStatus");
    if (status) status.textContent = msg;
    this.hooks.toast(msg);
    (origin ? destEl : originEl)?.focus();
    return null;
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
    if (result === "prompted" || result === "standalone") {
      guide?.classList.add("hidden");
      document.body.classList.remove("guide-open");
      return;
    }
    if (result === "ios") {
      const copy = guide?.querySelector("p");
      if (copy) copy.textContent = t("iosInstall");
      guide?.classList.remove("hidden");
      document.body.classList.add("guide-open");
      document.getElementById("landing")?.scrollTo(0, 0);
      document.querySelectorAll<HTMLElement>(".suite").forEach((el) => el.scrollTo(0, 0));
      return;
    }
    this.hooks.toast(t(result === "android" ? "androidInstall" : "manualInstall"));
  }

  private bindRoute(): void {
    document.getElementById("btnForecast")?.addEventListener("click", () => {
      const inputs = this.requireRouteInputs();
      if (inputs) void this.runForecast(inputs.origin, inputs.dest);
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
        b.textContent = `Example: ${p.origin} → ${p.destination}`;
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
    const focusSeg = (item: HTMLElement | null) => {
      if (!item) return;
      const index = Number(item.dataset.index);
      if (Number.isInteger(index)) this.map?.focusSegment(index);
    };
    document.getElementById("segmentList")?.addEventListener("click", (e) => {
      focusSeg((e.target as HTMLElement | null)?.closest<HTMLElement>("[data-index]") ?? null);
    });
    document.getElementById("segmentList")?.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const item = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-index]");
      if (!item) return;
      e.preventDefault();
      focusSeg(item);
    });
  }

  private bindPlanner(): void {
    document.getElementById("btnPlan")?.addEventListener("click", () => {
      this.readDepartureInputs();
      this.paintPlanner();
    });
    ["depA", "depB", "depC"].forEach((id) => {
      const el = document.getElementById(id);
      const update = () => {
        this.readDepartureInputs();
        this.paintPlanner();
      };
      el?.addEventListener("change", update);
      el?.addEventListener("input", update);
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
      const parts = [
        `${intel.origin.label} → ${intel.destination.label}`,
        ...(intel.cached ? ["Cached/offline"] : intel.weatherOffline ? ["Offline"] : []),
        new Date(intel.fetchedAt).toLocaleString(),
      ];
      if (intel.fallback) {
        // Approx. corridor only: no road km/min exist, so none are shown.
        parts.push("Approx. corridor — routing unavailable, so distance and duration are not shown");
      } else {
        if (intel.distanceKm != null && Number.isFinite(intel.distanceKm) && intel.distanceKm > 0) {
          parts.push(`${intel.distanceKm.toFixed(0)} km`);
        }
        if (intel.durationMin != null && Number.isFinite(intel.durationMin) && intel.durationMin > 0) {
          parts.push(`${Math.round(intel.durationMin)} min`);
        }
      }
      if (intel.geocodeNote) parts.push(intel.geocodeNote);
      status.textContent = parts.join(" · ");
    }
    const next = document.getElementById("nextClear");
    const nextClearLabel = intel.weatherOffline || intel.fallback ? "Unavailable" : intel.nextClearLabel;
    if (next) next.textContent = `${t("nextClear")}: ${nextClearLabel}`;
    const list = document.getElementById("segmentList");
    if (list) {
      list.innerHTML = intel.segments
        .map((s, i) => {
          const vis = formatVis(s.visibilityM);
          const fog = (s.visibilityM ?? 9999) < 1000 ? " fog" : "";
          // Fallback segment km is internal sample spacing, not a road
          // position: label samples by number instead of inventing km.
          const label = intel.fallback || !Number.isFinite(s.km) ? `Sample ${i + 1}` : `${s.km.toFixed(0)} km`;
          return `<li class="seg${fog}" data-index="${i}" data-km="${s.km}" data-testid="segment-${i}" role="button" tabindex="0"><b>${label}</b><span>${vis}</span></li>`;
        })
        .join("");
    }
    const cockpitNext = document.getElementById("cockpitNextClear");
    if (cockpitNext) cockpitNext.textContent = "";
  }

  private paintFogCard(): void {
    const demo = this.view === "cockpit" && this.hooks.isDemo();
    const pred = predictFog(this.intel, demo);
    document.querySelectorAll("[data-fog-card]").forEach((el) => {
      const cockpit = el.closest("#app") != null;
      el.textContent = cockpit && !demo ? "" : pred.label;
    });
    if (pred.label !== this.lastFogLabel) {
      this.lastFogLabel = pred.label;
      if (this.view === "route" && !demo && pred.kind === "deteriorate" && this.hooks.voice.enabled) this.hooks.voice.speak(fogSoonPhrase());
    }
  }

  private paintPlanner(): void {
    const host = document.getElementById("plannerCards");
    if (!host) return;
    if (!this.intel) {
      host.textContent = this.loading
        ? t("loadingRoute")
        : "Choose a route first: open Route, enter an origin and destination (or pick an example route), then compare departure times.";
      return;
    }
    const plans = compareDepartures(this.intel, this.departures);
    const usableHours = this.intel.segments.some((seg) => seg.hours.length > 0);
    if (this.intel.fallback || (!usableHours && this.intel.weatherOffline) || plans.every((p) => p.worstVisM == null)) {
      host.textContent = t("plannerNoData");
      return;
    }
    host.innerHTML = plans
      .map((p) =>
        p.worstVisM == null
          ? `<article class="plan-card" data-testid="plan-${p.hour}">
          <h3>${p.label}</h3>
          <p>${t("plannerWindowUnavailable")}</p>
        </article>`
          : `<article class="plan-card${p.best ? " best" : ""}" data-testid="plan-${p.hour}">
          <h3>${p.label}${p.best ? ` · ${t("bestWindow")}` : ""}</h3>
          <p>${t("worstVis")}: <b>${formatVis(p.worstVisM)}</b></p>
          <p>${t("fogRisk")}: <b>${p.fogRisk ?? "—"}%</b></p>
          <p>${t("rainChance")}: <b>${p.rainChance ?? "—"}%</b></p>
          <ol>${p.segments.map((s) => `<li>${s.km.toFixed(0)} km · ${formatVis(s.visibilityM)}${s.foggy ? " · " + fogWord() : ""}</li>`).join("")}</ol>
        </article>`,
      )
      .join("");
    const summary = document.createElement("p");
    summary.className = "plan-summary";
    summary.textContent = this.intel.origin.label + " → " + this.intel.destination.label + " · " + this.intel.timezone;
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
      if (line) line.textContent = `${t("expiresIn")} ${expiryClock(r)} · Saved on this device only`;
    });
  }

  private renderReports(): void {
    const host = document.getElementById("reportList");
    if (!host) return;
    const reports = loadReports();
    // Personal notes only: no confirm button — nobody else can see a note,
    // so a confirmation count would only ever be the author confirming
    // their own note.
    host.innerHTML = reports.map((r) => reportCard(r)).join("") || `<p class="fine">${t("noReports")}</p>`;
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
    this.hooks.toast("Saved on this device only.");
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
    const destEl = document.getElementById("destInput") as HTMLInputElement | null;
    const dest = destEl?.value.trim() || "";
    if (!dest) {
      const msg = "Enter a destination first, or pick an example route.";
      const status = document.getElementById("routeStatus");
      if (status) status.textContent = msg;
      this.hooks.toast(msg);
      destEl?.focus();
      return;
    }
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
          source: "gps",
        };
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
    document.getElementById("togRain")?.classList.toggle("on", this.map.layers.rain);
    if (this.intel) this.map.drawRoute(this.intel);
    this.map.drawReports(loadReports());
  }

  private async toggleLayer(key: "rain" | "fog" | "reports"): Promise<void> {
    if (!this.map) await this.ensureMap();
    if (!this.map) return;
    const wanted = !this.map.layers[key];
    const layers = await this.map.setLayers({ [key]: wanted });
    const actual = layers[key];
    document.getElementById(key === "rain" ? "togRain" : key === "fog" ? "togFog" : "togReports")?.classList.toggle("on", actual);
    if (key === "rain" && wanted && !actual) this.hooks.toast(t("rainUnavailable"));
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
    if (intel.fallback || intel.distanceKm == null) return;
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
    <p class="fine" data-expiry="${r.expiresAt}">${t("expiresIn")} ${expiryClock(r)} · Saved on this device only</p>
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
