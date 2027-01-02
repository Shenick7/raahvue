import "./styles.css";
import { canvasPngBlob, drawJourneyCard } from "./suite/journeyCardDraw";
import {
  buildJourneyCardModel,
  parseDepartParam,
  sharePageUrl,
  type CardSize,
} from "./suite/journeyCardModel";
import { loadJourneyIntel } from "./suite/journeyIntel";
import { shareJourneyCard } from "./suite/journeyShare";
import { downloadBlob } from "./capture";
import { buildRouteIntel, loadRouteCache, ROUTE_PRESETS, type RouteIntel } from "./suite/routeIntel";

const originInput = document.getElementById("shareOrigin") as HTMLInputElement;
const destInput = document.getElementById("shareDest") as HTMLInputElement;
const departInput = document.getElementById("shareDepart") as HTMLInputElement;
const statusEl = document.getElementById("shareStatus") as HTMLElement;
const preview = document.getElementById("sharePreview") as HTMLImageElement;
const canvas = document.getElementById("shareCanvas") as HTMLCanvasElement;
const storyBtn = document.getElementById("btnStory") as HTMLButtonElement;
const squareBtn = document.getElementById("btnSquare") as HTMLButtonElement;
const makeBtn = document.getElementById("btnMakeCard") as HTMLButtonElement;
const shareBtn = document.getElementById("btnShareCard") as HTMLButtonElement;
const downloadBtn = document.getElementById("btnDownloadCard") as HTMLButtonElement;
const presetHost = document.getElementById("sharePresets") as HTMLElement;

let size: CardSize = "story";
let lastBlob: Blob | null = null;
let lastRoute: RouteIntel | null = null;
let busy = false;

function setStatus(text: string, kind: "ok" | "err" | "note" = "ok"): void {
  statusEl.textContent = text;
  statusEl.dataset.kind = kind;
}

function currentDepart(): { hour: number; minute: number } | null {
  return parseDepartParam(departInput.value || null);
}

function syncSizeButtons(): void {
  storyBtn.classList.toggle("on", size === "story");
  squareBtn.classList.toggle("on", size === "square");
  storyBtn.setAttribute("aria-pressed", String(size === "story"));
  squareBtn.setAttribute("aria-pressed", String(size === "square"));
  preview.dataset.size = size;
}

function fillFromQueryOrCache(): void {
  const params = new URLSearchParams(location.search);
  const origin = params.get("origin")?.trim() || "";
  const dest = params.get("destination")?.trim() || "";
  const depart = parseDepartParam(params.get("depart"));
  if (origin) originInput.value = origin;
  if (dest) destInput.value = dest;
  if (depart) {
    departInput.value = `${String(depart.hour).padStart(2, "0")}:${String(depart.minute).padStart(2, "0")}`;
  } else if (!departInput.value) {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date());
    const hour = parts.find((p) => p.type === "hour")?.value ?? "00";
    const minute = parts.find((p) => p.type === "minute")?.value ?? "00";
    departInput.value = `${hour}:${minute}`;
  }
  if (!originInput.value || !destInput.value) {
    const cached = loadRouteCache({ offline: true });
    if (cached) {
      if (!originInput.value) originInput.value = cached.queryOrigin || cached.origin.label;
      if (!destInput.value) destInput.value = cached.queryDestination || cached.destination.label;
      lastRoute = cached;
    }
  }
}

async function renderCard(route: RouteIntel): Promise<void> {
  setStatus("Fetching live fog, smoke and air-quality readings…", "note");
  const intel = await loadJourneyIntel(route.origin, route.destination);
  const model = buildJourneyCardModel(route, intel, currentDepart());
  drawJourneyCard(canvas, model, size);
  lastBlob = await canvasPngBlob(canvas);
  preview.src = URL.createObjectURL(lastBlob);
  preview.hidden = false;
  shareBtn.disabled = false;
  downloadBtn.disabled = false;
  const chipNote =
    model.originChips.length || model.destChips.length
      ? "Live chips use only matched official readings."
      : "No matching live chips were available, so those chips were left off.";
  setStatus(`${model.title} card ready. ${chipNote}`, "ok");
}

async function makeCard(): Promise<void> {
  const origin = originInput.value.trim();
  const dest = destInput.value.trim();
  if (!origin || !dest) {
    setStatus("Enter both origin and destination, or pick an example route.", "err");
    return;
  }
  if (busy) return;
  busy = true;
  makeBtn.disabled = true;
  shareBtn.disabled = true;
  downloadBtn.disabled = true;
  setStatus("Loading the real route forecast…", "note");
  try {
    const cached = loadRouteCache({ originName: origin, destName: dest, offline: !navigator.onLine });
    const route =
      cached && navigator.onLine === false
        ? cached
        : await buildRouteIntel(origin, dest);
    lastRoute = route;
    const depart = currentDepart();
    const next = sharePageUrl(origin, dest, depart ? `${String(depart.hour).padStart(2, "0")}:${String(depart.minute).padStart(2, "0")}` : undefined);
    history.replaceState(null, "", `/share?${new URL(next).searchParams.toString()}`);
    await renderCard(route);
  } catch (err) {
    lastBlob = null;
    preview.hidden = true;
    setStatus(err instanceof Error ? err.message : String(err), "err");
  } finally {
    busy = false;
    makeBtn.disabled = false;
  }
}

async function redrawIfReady(): Promise<void> {
  if (!lastRoute || busy) return;
  busy = true;
  try {
    await renderCard(lastRoute);
  } catch (err) {
    setStatus(err instanceof Error ? err.message : String(err), "err");
  } finally {
    busy = false;
  }
}

ROUTE_PRESETS.forEach((preset) => {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "chip";
  b.dataset.testid = `share-preset-${preset.id}`;
  b.textContent = `Example: ${preset.origin} → ${preset.destination}`;
  b.addEventListener("click", () => {
    originInput.value = preset.origin;
    destInput.value = preset.destination;
    void makeCard();
  });
  presetHost.appendChild(b);
});

storyBtn.addEventListener("click", () => {
  size = "story";
  syncSizeButtons();
  void redrawIfReady();
});
squareBtn.addEventListener("click", () => {
  size = "square";
  syncSizeButtons();
  void redrawIfReady();
});
makeBtn.addEventListener("click", () => void makeCard());
document.getElementById("shareForm")?.addEventListener("submit", (e) => {
  e.preventDefault();
  void makeCard();
});
shareBtn.addEventListener("click", () => {
  if (!lastBlob || !lastRoute) return;
  const name = `raahvue-${size}-${lastRoute.origin.label.split(",")[0]}-${lastRoute.destination.label.split(",")[0]}.png`.replace(/\s+/g, "-");
  void shareJourneyCard(
    lastBlob,
    name,
    `RaahVue journey: ${lastRoute.origin.label} → ${lastRoute.destination.label}`,
    `Road journey card from RaahVue · https://raahvue.pages.dev/share`,
  )
    .then((result) => {
      if (result === "shared") setStatus("Share sheet opened.", "ok");
      else if (result === "opened") setStatus("Share is unavailable here, so the image opened in a new tab. Save it, then share to WhatsApp or Instagram.", "note");
      else setStatus("Share is unavailable here, so the image was downloaded.", "note");
    })
    .catch((err: unknown) => {
      if (err instanceof DOMException && err.name === "AbortError") setStatus("Share cancelled.", "note");
      else setStatus(err instanceof Error ? err.message : String(err), "err");
    });
});
downloadBtn.addEventListener("click", () => {
  if (!lastBlob || !lastRoute) return;
  const name = `raahvue-${size}-journey.png`;
  downloadBlob(lastBlob, name);
  setStatus("Download started. On iPhone, save the image from the new tab if needed.", "ok");
});

fillFromQueryOrCache();
syncSizeButtons();
shareBtn.disabled = true;
downloadBtn.disabled = true;
if (originInput.value && destInput.value) void makeCard();
else setStatus("Choose a route to draw a shareable journey card from real forecast and live India readings.", "note");
