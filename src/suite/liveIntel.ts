const INTEL_BASE = "https://india-intel-worker.darshancalendar.workers.dev";

interface CorridorStation {
  iata: string;
  city: string;
  visibKm: number | null;
  wxLabel: string;
  observedAtIST: string;
}

interface CorridorItem {
  id: string;
  name: string;
  highway: string;
  worstVisibKm: number | null;
  hazard: string;
  severity: "good" | "moderate" | "poor" | "severe" | "unavailable";
  caution: string;
  stationReadings: CorridorStation[];
  matchingAlerts: number;
  observedAtIST: string | null;
}

interface MetarItem {
  iata: string;
  city: string;
  visibKm: number | null;
  tempC: number | null;
  wxLabel: string;
  severity: "good" | "moderate" | "poor" | "severe";
  observedAtIST: string;
}

interface FeedEnvelope<T> {
  source: { name: string; url: string; licence: string; attribution: string };
  status: "ok" | "degraded" | "unconfigured" | "disabled";
  stale: boolean;
  fetchedAtIST: string;
  sourceUpdatedAtIST: string | null;
  count: number;
  note?: string;
  data: T;
}

interface StatusFeed {
  id: string;
  name: string;
  status: string;
  stale: boolean;
  fetchedAtIST: string | null;
  sourceUpdatedAtIST: string | null;
  note?: string;
}

interface StatusDoc {
  checkedAtIST: string;
  feeds: StatusFeed[];
}

const SEV_LABEL: Record<string, string> = {
  good: "CLEAR",
  moderate: "MODERATE",
  poor: "LOW VIS",
  severe: "SEVERE",
  unavailable: "UNAVAILABLE",
};

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function fetchJson<T>(path: string, timeoutMs = 7000): Promise<T> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(`${INTEL_BASE}${path}`, { signal: ctrl.signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return (await resp.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
}

export function bootLiveIntel(): void {
  const host = document.getElementById("liveCorridors");
  if (!host) return;

  let activeTab: "corridors" | "airports" = "corridors";
  let lastCorridors: FeedEnvelope<CorridorItem[]> | null = null;
  let lastMetar: FeedEnvelope<MetarItem[]> | null = null;
  let lastStatus: StatusDoc | null = null;

  const render = (errorMsg?: string) => {
    const freshBadge = lastCorridors
      ? lastCorridors.stale || lastCorridors.status === "degraded"
        ? `<span class="intel-pill sev-moderate" role="status">STALE · Last verified ${esc(lastCorridors.sourceUpdatedAtIST ?? lastCorridors.fetchedAtIST)}</span>`
        : `<span class="intel-pill sev-good" role="status">LIVE · ${esc(lastCorridors.sourceUpdatedAtIST ?? lastCorridors.fetchedAtIST)}</span>`
      : errorMsg
      ? `<span class="intel-pill sev-poor" role="status">OFFLINE FALLBACK</span>`
      : `<span class="intel-pill sev-unavailable" role="status">LOADING…</span>`;

    const aqiFeed = lastStatus?.feeds.find((f) => f.id === "cpcb-aqi");
    const aqiNote =
      aqiFeed && aqiFeed.status !== "ok"
        ? `<p class="intel-note">CPCB AQI: <strong>${esc(aqiFeed.status)}</strong> — showing verified NOAA METAR visibility &amp; NDMA SACHET alerts only (never fabricated data).</p>`
        : "";

    let bodyHtml: string;
    if (errorMsg && !lastCorridors) {
      bodyHtml = `<div class="intel-fallback" role="alert">
        <p>Live India corridor visibility feed is temporarily unreachable (${esc(errorMsg)}). On-device camera filters and offline tools continue working normally.</p>
        <button type="button" class="intel-retry" id="intelRetryBtn">Retry live feed</button>
      </div>`;
    } else if (!lastCorridors) {
      bodyHtml = `<p class="intel-loading">Fetching live NOAA METAR visibility &amp; NDMA SACHET corridor briefing…</p>`;
    } else if (activeTab === "corridors") {
      bodyHtml = `<ul class="intel-list" aria-label="India highway corridor visibility">${lastCorridors.data
        .map((c) => {
          const vis = c.worstVisibKm !== null ? `${c.worstVisibKm} km` : "—";
          const alertChip = c.matchingAlerts > 0 ? ` · ${c.matchingAlerts} NDMA alert${c.matchingAlerts > 1 ? "s" : ""}` : "";
          const stations = c.stationReadings
            .map((s) => `${esc(s.iata)} ${s.visibKm !== null ? s.visibKm + " km" : "—"} (${esc(s.wxLabel)})`)
            .join(" · ");
          return `<li class="intel-card">
            <div class="intel-row">
              <div>
                <strong class="intel-name">${esc(c.name)}</strong>
                <span class="intel-sub">${esc(c.highway)}${alertChip}</span>
              </div>
              <span class="intel-pill sev-${esc(c.severity)}">${SEV_LABEL[c.severity] ?? c.severity} · ${esc(vis)}</span>
            </div>
            <p class="intel-caution">${esc(c.caution)}</p>
            <p class="intel-stations">${stations}</p>
          </li>`;
        })
        .join("")}</ul>`;
    } else {
      const airports = (lastMetar?.data ?? []).slice(0, 8);
      bodyHtml = `<ul class="intel-list" aria-label="Indian airport visibility readings">${airports
        .map((a) => {
          const vis = a.visibKm !== null ? `${a.visibKm} km` : "—";
          const temp = a.tempC !== null ? `${a.tempC}°C` : "—";
          return `<li class="intel-card">
            <div class="intel-row">
              <div>
                <strong class="intel-name">${esc(a.city)} (${esc(a.iata)})</strong>
                <span class="intel-sub">${esc(a.wxLabel)} · ${esc(temp)} · ${esc(a.observedAtIST)}</span>
              </div>
              <span class="intel-pill sev-${esc(a.severity)}">${SEV_LABEL[a.severity] ?? a.severity} · ${esc(vis)}</span>
            </div>
          </li>`;
        })
        .join("")}</ul>`;
    }

    const attrHtml = lastCorridors
      ? `<footer class="intel-foot">
          <span>${esc(lastCorridors.source.attribution)}</span>
          <span>Fetched: ${esc(lastCorridors.fetchedAtIST)} · <a href="${INTEL_BASE}/v1/status" target="_blank" rel="noopener noreferrer">Feed status</a></span>
        </footer>`
      : "";

    host.innerHTML = `
      <div class="intel-head">
        <div>
          <h2 id="liveIntelHeading">Live India Highway &amp; Fog Briefing</h2>
          <p class="intel-desc">Official airport visibility (METAR) &amp; NDMA SACHET alerts along major corridors. Colour-blind-safe scale.</p>
        </div>
        ${freshBadge}
      </div>
      <div class="intel-tabs" role="tablist" aria-label="Visibility briefing view">
        <button type="button" role="tab" aria-selected="${activeTab === "corridors"}" class="intel-tab ${activeTab === "corridors" ? "active" : ""}" data-tab="corridors">Highway corridors</button>
        <button type="button" role="tab" aria-selected="${activeTab === "airports"}" class="intel-tab ${activeTab === "airports" ? "active" : ""}" data-tab="airports">Lowest visibility cities</button>
      </div>
      ${aqiNote}
      ${bodyHtml}
      ${attrHtml}
    `;

    host.querySelectorAll<HTMLButtonElement>(".intel-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeTab = btn.dataset.tab === "airports" ? "airports" : "corridors";
        render();
      });
    });
    host.querySelector("#intelRetryBtn")?.addEventListener("click", () => {
      void load();
    });
  };

  const load = async () => {
    render();
    try {
      const [corridors, metar, status] = await Promise.all([
        fetchJson<FeedEnvelope<CorridorItem[]>>("/v1/public/corridors"),
        fetchJson<FeedEnvelope<MetarItem[]>>("/v1/public/metar"),
        fetchJson<StatusDoc>("/v1/status?format=json").catch(() => null),
      ]);
      lastCorridors = corridors;
      lastMetar = metar;
      lastStatus = status;
      render();
    } catch (err) {
      render(err instanceof Error ? err.message : "Network error");
    }
  };

  void load();
}
