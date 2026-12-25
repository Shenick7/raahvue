import {
  CanvasRecorder,
  downloadBlob,
  snapshotCanvas,
  snapshotSideBySide,
} from "./capture";
import { BasicPipeline } from "./gl/basic";
import { FogPipeline, type FramePipeline } from "./gl/pipeline";
import { intelIntervalMs } from "./intel/device";
import { CopilotEngine } from "./intel/engine";
import { SpeedSensor } from "./intel/gps";
import { drawOverlay } from "./intel/overlay";
import { RouteForecast } from "./intel/route";
import type { Track, VisibilityReading } from "./intel/types";
import { phraseFor, VoiceCopilot, voiceOnPhrase, voiceSupported } from "./intel/voice";
import {
  DEFAULT_STRENGTH,
  PRESETS,
  PRESET_META,
  STORE_KEY,
  applyTune,
  autoTarget,
  clamp,
  cloneParams,
  lerpParams,
  syncSliderTune,
} from "./presets";
import { CameraSession, formatCameraError } from "./sources/camera";
import { DemoRenderer } from "./sources/demo";
import { classifyMediaFile, loadMediaFile } from "./sources/media";
import { FOG_PHOTO_URL, loadFoggyRoadPhoto } from "./sources/photo";
import type { DemoId, FrameSource, PresetId, TuneKey, TuneParams } from "./types";
import { TUNE_KEYS } from "./types";
import { DashcamRecorder } from "./suite/dashcam";
import { SuiteController } from "./suite/views";
import { applyI18n, displayHazard, t } from "./i18n";
import { mountEyesGuides, mountSafetyGate } from "./suite/safetyGate";

const TUNE_META: { k: TuneKey; name: string; min: number; max: number; step: number }[] = [
  { k: "focus", name: "Raah Focus", min: 0, max: 1, step: 0.01 },
  { k: "dehaze", name: "Dehaze", min: 0, max: 1, step: 0.01 },
  { k: "contrast", name: "Contrast", min: 0, max: 1, step: 0.01 },
  { k: "glare", name: "Glare Guard", min: 0, max: 1, step: 0.01 },
  { k: "shadow", name: "Shadow Lift", min: 0, max: 1, step: 0.01 },
  { k: "sharp", name: "Sharpness", min: 0, max: 1, step: 0.01 },
  { k: "edge", name: "Edge Assist", min: 0, max: 1, step: 0.01 },
  { k: "warmth", name: "Warmth / Amber", min: 0, max: 1, step: 0.01 },
  { k: "scale", name: "Resolution Scale", min: 0.5, max: 1.25, step: 0.05 },
];

interface Saved {
  preset?: PresetId;
  p?: Partial<TuneParams>;
  split?: number;
  compare?: boolean;
  hazards?: boolean;
  hud?: boolean;
  strength?: number;
  roadZoom?: boolean;
}

const SHEETS = ["modeSheet", "moreSheet", "sceneSheet", "tune", "about"] as const;

export async function boot(): Promise<void> {
  const $ = <T extends HTMLElement>(id: string) => {
    const el = document.getElementById(id);
    if (!el) throw new Error("Missing #" + id);
    return el as T;
  };

  const landing = $("landing");
  const app = $("app");
  let canvas = $<HTMLCanvasElement>("gl");
  const ar = $<HTMLCanvasElement>("ar");
  const vid = $<HTMLVideoElement>("vid");
  const fileIn = $<HTMLInputElement>("file");
  const landErr = $("landErr");
  const toastEl = $("toast");
  const hist = $<HTMLCanvasElement>("hist");

  let pipeline: FramePipeline;
  try {
    pipeline = new FogPipeline(canvas);
  } catch (e) {
    // No WebGL, or the GPU driver rejected a shader. Keep the whole app usable
    // (route, planner, hazards) on a plain 2D canvas instead of stopping here.
    console.warn("RaahVue: WebGL pipeline unavailable, using basic mode", e);
    const fresh = canvas.cloneNode(false) as HTMLCanvasElement;
    canvas.replaceWith(fresh);
    canvas = fresh;
    try {
      pipeline = new BasicPipeline(canvas);
      landErr.textContent = t("basicMode");
      landErr.classList.add("note");
    } catch (e2) {
      landErr.textContent = e2 instanceof Error ? e2.message : String(e2);
      return;
    }
  }

  const demo = new DemoRenderer();
  const camera = new CameraSession(vid);
  camera.onInterrupted = () => {
    if (source?.kind !== "camera") return;
    goHome();
    landErr.textContent = "Camera access was interrupted. Allow camera access and start again, or upload a photo or video.";
  };
  const recorder = new CanvasRecorder();
  const dashcam = new DashcamRecorder();
  dashcam.onError = () => {
    resetRecordingUi();
    toast(t("dashcamFail"));
  };
  const copilot = new CopilotEngine();
  const voice = new VoiceCopilot();
  const speed = new SpeedSensor();
  const route = new RouteForecast();
  const suite = new SuiteController({
    voice,
    toast: (msg) => toast(msg),
    isDemo: () => source?.kind === "demo",
    openInfo: () => openAbout(landing.classList.contains("hidden") === false),
    enterCockpitHome: () => {
      dismissSheets();
      if (!source) {
        app.classList.add("hidden");
        landing.classList.remove("hidden");
        suite.onHome();
      } else {
        landing.classList.add("hidden");
        app.classList.remove("hidden");
        suite.onCockpitEnter();
        // Controls may have faded while another view was open: show them again.
        bumpIdle();
      }
    },
    closeSheets: () => dismissSheets(),
  });

  let source: FrameSource | null = null;
  let preset: PresetId = "dense";
  let params: TuneParams = cloneParams(PRESETS.dense);
  let compare = true;
  let split = 0.5;
  let hazards = false;
  let hud = false;
  let strength = DEFAULT_STRENGTH;
  let holdOriginal = false;
  let session = 0;
  let gpsRequested = false;
  let routeOn = false;
  let lastRouteFetch = 0;
  let idleTimer = 0;
  let toastTimer = 0;
  let fpsCount = 0;
  let fpsT = performance.now();
  let lastFps = 0;
  let digitalZoom = 1;
  // Road zoom is the default cockpit view (1.8x on the road band); the
  // chip/More toggle turns it off and that choice is remembered.
  let roadZoom = true;
  let wakeLock: WakeLockSentinel | null = null;
  const pointers = new Map<number, { x: number; y: number }>();
  let pinch0 = 0;
  let zoom0 = 1;
  let draggingWipe = false;
  let tracks: Track[] = [];
  let visibility: VisibilityReading = {
    condition: "WAITING",
    visibilityLabel: "Waiting",
    haze: 0,
    luma: 0,
    hazeClass: "Unknown",
    meteoVisibilityM: null,
  };
  let prevCondition = visibility.condition;
  let lastIntel = 0;
  let demoT0 = performance.now();

  const wipe = $("wipe");

  restore();
  buildPresets();
  buildSliders();
  const preview = document.getElementById("fogPhotoPreview") as HTMLImageElement | null;
  if (preview) preview.src = FOG_PHOTO_URL;
  mountEyesGuides();
  applyI18n();
  mountSafetyGate(() => syncChromeHeight());
  suite.boot();
  window.addEventListener("resize", syncChromeHeight);
  const chromeEl = document.getElementById("chrome");
  const tabsEl = document.getElementById("pillTabs");
  if ("ResizeObserver" in window) {
    const chromeObserver = new ResizeObserver(() => syncChromeHeight());
    if (chromeEl) chromeObserver.observe(chromeEl);
    if (tabsEl) chromeObserver.observe(tabsEl);
  }
  syncChromeHeight();
  syncUi();

  $("btnCamera").addEventListener("click", () => void startCamera());
  $("btnFile").addEventListener("click", () => fileIn.click());
  $("btnFileApp").addEventListener("click", () => fileIn.click());
  $("btnFogPhoto").addEventListener("click", () => void startFogPhoto());
  $("fogPhotoCard").addEventListener("click", () => void startFogPhoto());
  $("btnFogPhotoApp").addEventListener("click", () => void startFogPhoto());
  $("btnAboutLand").addEventListener("click", () => openAbout(true));
  fileIn.addEventListener("change", () => void onFile());
  $("btnHome").addEventListener("click", goHome);
  $("btnHomeDesk").addEventListener("click", goHome);
  $("btnMode").addEventListener("click", () => openSheet("modeSheet"));
  $("btnMore").addEventListener("click", () => openSheet("moreSheet"));
  const toggleRoadZoom = () => {
    roadZoom = !roadZoom;
    digitalZoom = roadZoom ? 1.8 : 1;
    applyRoadZoom();
    persist();
    bumpIdle();
  };
  $("btnRoadZoom").addEventListener("click", () => { toggleRoadZoom(); closeSheets(); });
  document.getElementById("btnRoadZoomChip")?.addEventListener("click", toggleRoadZoom);
  document.getElementById("btnRoadZoomDesk")?.addEventListener("click", toggleRoadZoom);
  $("btnScenes").addEventListener("click", () => openSheet("sceneSheet"));
  $("btnScenesDesk").addEventListener("click", () => openSheet("sceneSheet"));
  $("btnTune").addEventListener("click", () => openSheet("tune"));
  $("btnAbout").addEventListener("click", () => openAbout(false));
  $("btnAboutDesk").addEventListener("click", () => openAbout(false));
  $("btnCloseAbout").addEventListener("click", closeSheets);
  $("sheetBackdrop").addEventListener("click", closeSheets);
  document.querySelectorAll("[data-close]").forEach((el) => {
    el.addEventListener("click", closeSheets);
  });
  const toggleCompare = () => {
    compare = !compare;
    persist();
    syncUi();
    bumpIdle();
  };
  const toggleHazards = () => {
    hazards = !hazards;
    copilot.reset();
    tracks = [];
    copilot.hazardsOn = hazards;
    if (!hazards) { ar.hidden = true; ar.width = 1; }
    if (hazards && source) copilot.startMl();
    else voice.cancel();
    updateTelemetry();
    persist();
    syncUi();
    bumpIdle();
  };
  const toggleVoice = () => {
    if (source?.kind === "demo") {
      voice.setSuppressed(true);
      toast("Voice alerts off in simulation");
      syncUi();
      bumpIdle();
      return;
    }
    if (!voiceSupported()) {
      voice.setEnabled(false);
      toast("Voice alerts are not available in this browser.");
      syncUi();
      bumpIdle();
      return;
    }
    voice.setEnabled(!voice.enabled);
    if (voice.enabled) voice.speak(voiceOnPhrase(), true);
    syncUi();
    bumpIdle();
  };
  const toggleHud = () => {
    hud = !hud;
    persist();
    syncUi();
    bumpIdle();
      toast(hud ? t("hudOn") : t("hudOff"));
  };
  $("btnCompare").addEventListener("click", toggleCompare);
  $("btnCompareDesk").addEventListener("click", toggleCompare);
  const bindHold = (btn: HTMLElement) => {
    const start = (e: Event) => {
      e.preventDefault();
      holdOriginal = true;
      syncUi();
      bumpIdle();
    };
    const end = () => {
      holdOriginal = false;
      syncUi();
    };
    btn.addEventListener("pointerdown", start);
    btn.addEventListener("pointerup", end);
    btn.addEventListener("pointerleave", end);
    btn.addEventListener("pointercancel", end);
  };
  bindHold($("btnHold"));
  bindHold($("btnHoldDesk"));
  const bindStrength = (inp: HTMLInputElement) => {
    inp.addEventListener("input", () => {
      strength = clamp(parseFloat(inp.value) / 100, 0, 1);
      persist();
      syncUi();
      bumpIdle();
    });
  };
  bindStrength($<HTMLInputElement>("strength"));
  bindStrength($<HTMLInputElement>("strengthDesk"));
  $("btnHazard").addEventListener("click", toggleHazards);
  $("btnHazardDesk").addEventListener("click", toggleHazards);
  $("btnVoice").addEventListener("click", toggleVoice);
  $("btnVoiceDesk").addEventListener("click", toggleVoice);
  $("btnHud").addEventListener("click", toggleHud);
  $("btnHudDesk").addEventListener("click", toggleHud);
  $("btnRoute").addEventListener("click", () => toggleRoute());
  $("btnRouteDesk").addEventListener("click", () => toggleRoute());
  $("routePill").addEventListener("click", () => {
    if (source?.kind === "demo") {
      toast("SIMULATED · ~sim " + (route.reading.label || t("routeAhead")));
      bumpIdle();
      return;
    }
    toggleRoute();
  });
  $("speedPill").addEventListener("click", () => {
    if (source?.kind === "demo") return;
    gpsRequested = !gpsRequested;
    if (gpsRequested) speed.startGps();
    else if (!routeOn) speed.clear();
    toast(gpsRequested ? t("gpsOn") : routeOn ? "GPS still used for Route ahead" : "GPS off");
    bumpIdle();
  });
  const resetAuto = () => {
    preset = "auto";
    params = autoTarget(pipeline.getStats().haze, pipeline.getStats().luma, pipeline.getStats().highlight, 1);
    persist();
    syncUi();
    toast(t("resetAuto"));
  };
  $("btnReset").addEventListener("click", resetAuto);
  $("btnResetDesk").addEventListener("click", resetAuto);
  $("btnSnap").addEventListener("click", () => void takeSnap(false));
  $("btnSnapDesk").addEventListener("click", () => void takeSnap(false));
  $("btnSide").addEventListener("click", () => void takeSnap(true));
  $("btnRec").addEventListener("click", () => void toggleRec());
  $("btnDash").addEventListener("click", () => void toggleDashcam());
  $("btnDashDesk").addEventListener("click", () => void toggleDashcam());
  $("btnSwitch").addEventListener("click", () => void switchCam());
  $("btnTorch").addEventListener("click", () => void toggleTorch());
  $<HTMLInputElement>("zoom").addEventListener("input", (e) => {
    const v = parseFloat((e.target as HTMLInputElement).value);
    void setZoom(v);
  });

  wipe.addEventListener("pointerdown", (e) => {
    draggingWipe = true;
    wipe.setPointerCapture(e.pointerId);
    moveSplit(e.clientX);
  });
  wipe.addEventListener("pointermove", (e) => {
    if (draggingWipe) moveSplit(e.clientX);
  });
  wipe.addEventListener("pointerup", () => {
    draggingWipe = false;
    persist();
  });

  canvas.addEventListener("pointerdown", onPtrDown);
  canvas.addEventListener("pointermove", onPtrMove);
  canvas.addEventListener("pointerup", onPtrUp);
  canvas.addEventListener("pointercancel", onPtrUp);

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { closeSheets(); return; }
    if (!source || app.classList.contains("hidden")) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (e.key === " ") {
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      e.preventDefault();
      holdOriginal = true;
      syncUi();
      bumpIdle();
      return;
    }
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "BUTTON") return;
    const map: Record<string, PresetId> = {
      "1": "auto",
      "2": "light",
      "3": "dense",
      "4": "night",
      "5": "rain",
      "6": "lane",
      "7": "amber",
      "8": "off",
      "9": "focus",
    };
    if (map[e.key]) setPreset(map[e.key]);
    if (e.key === "c" || e.key === "C") toggleCompare();
    if (e.key === "t" || e.key === "T") openSheet("tune");
    if (e.key === "h" || e.key === "H") toggleHud();
    if (e.key === "m" || e.key === "M") toggleVoice();
  });
  window.addEventListener("keyup", (e) => {
    if (e.key !== " ") return;
    if (!holdOriginal) return;
    holdOriginal = false;
    syncUi();
  });

  document.addEventListener("visibilitychange", () => {
    copilot.reset();
    tracks = [];
    cameraTime = -1;
    videoTick = "";
    renderFailedAt = 0;
    if (document.visibilityState === "visible" && source) {
      if (hazards) copilot.startMl();
      pipeline.resetTemporal();
      void acquireWake();
      if (source.element instanceof HTMLVideoElement) void source.element.play().catch(() => undefined);
    }
  });

  window.addEventListener("pagehide", goHome);
  window.addEventListener("online", () => {
    if (source && !document.hidden && hazards && copilot.aiStatus === "offline") copilot.startMl();
  });
  requestAnimationFrame(loop);
  exposeTestApi();

  let previousFrame = 0;
  let cameraTime = -1;
  let videoTick = "";
  let lastProgress = 0;
  let renderFailedAt = 0;
  let retryPlayback = false;
  let frameWatchGen = 0;
  const watchVideoFrames = (video: HTMLVideoElement) => {
    const gen = ++frameWatchGen;
    const step = () => {
      if (gen !== frameWatchGen) return;
      video.dataset.frameTick = String((Number(video.dataset.frameTick || "0") + 1) % 1_000_000);
      if ("requestVideoFrameCallback" in video) {
        video.requestVideoFrameCallback(step);
      }
    };
    if ("requestVideoFrameCallback" in video) video.requestVideoFrameCallback(step);
  };
  const mobile = matchMedia("(pointer: coarse)").matches;
  function stalled(message: string) {
    goHome();
    landErr.textContent = message;
  }
  function loop(now: number): void {
    requestAnimationFrame(loop);
    if (!source || document.hidden) return;
    try {
      renderFrame(now);
    } catch (err) {
      console.error(err);
    }
  }
  function renderFrame(now: number): void {
    if (!source) return;
    // Avoid doing a full multipass render at the screen's 60/120 Hz
    // when the camera supplies only 24–30 frames per second.
    if (source.kind === "camera" || source.kind === "video") {
      const interval = pipeline instanceof BasicPipeline ? 64 : mobile ? 40 : 32;
      if (now - previousFrame < interval) return;
    }
    if (source.kind === "camera" || source.kind === "video") {
      const media = source.element;
      if (media instanceof HTMLVideoElement) {
        const tick = media.dataset.frameTick || "";
        const timeMoved = media.currentTime !== cameraTime;
        // Some Android camera streams keep currentTime at 0 while frames
        // still arrive. Count those frames, but a frozen non-zero clock
        // still means the preview stalled.
        const tickMoved = tick !== videoTick && media.currentTime === 0;
        if (timeMoved || tickMoved) {
          cameraTime = media.currentTime;
          videoTick = tick;
          lastProgress = now;
          retryPlayback = false;
        } else if (now - lastProgress > 4000) {
          stalled(source.kind === "camera"
            ? "Camera stopped updating. Start the camera again to retry."
            : "Video stopped updating. Load the clip again, or try a shorter MP4 or WebM file.");
          return;
        } else if (now - lastProgress > 1200 && !retryPlayback) {
          retryPlayback = true;
          void media.play().catch(() => undefined);
        }
      }
    }
    speed.expire();
    source.tick?.(now);
    const dt = Math.min(150, now - previousFrame);
    previousFrame = now;
    if (preset === "auto") {
      const st = pipeline.getStats();
      const target = autoTarget(st.haze, st.luma, st.highlight, params.scale);
      params = lerpParams(params, target, 1 - Math.exp(-dt / 360));
    }
    let ok = false;
    try {
      ok = pipeline.render(source.element, params, compare && !holdOriginal, imageSplit(), preset === "off" || holdOriginal, strength);
    } catch (err) {
      console.error(err);
    }
    if (!ok) {
      renderFailedAt ||= now;
      if (now - renderFailedAt > 4000) {
        stalled("Preview interrupted. Reopen the camera or file to retry.");
        return;
      }
      tracks = [];
      $("alertBanner").classList.add("hidden");
      $("condLabel").textContent = "Waiting for video";
      $("visLabel").textContent = "";
      drawOverlay(ar, canvas, [], { hazards: false, hud, demo: source.kind === "demo" });
      return;
    }
    renderFailedAt = 0;
    fpsCount++;

    if (source.kind === "demo") {
      speed.tickDemo((now - demoT0) / 1000);
      route.tickDemo(now, speed.speedKmh);
      updateRoutePill();
      suite.tickDemo();
    } else if (routeOn && now - lastRouteFetch > 1200) {
      lastRouteFetch = now;
      void route.updateLive(speed.fix, Date.now()).then(() => updateRoutePill());
    }
    if (now - lastIntel > intelIntervalMs()) {
      lastIntel = now;
      const wet = source.kind === "demo" ? demo.wetHint() : false;
      const reading = copilot.analyze(source.element, pipeline.getStats(), wet, now, suite.currentVisibilityM?.() ?? null);
      tracks = reading.tracks;
      visibility = reading.visibility;
      updateTelemetry();
      maybeSpeak();
    }
    // Do not clear and repaint a full retina canvas on every camera frame.
    if (tracks.length || !ar.hidden) {
      ar.hidden = tracks.length === 0;
      if (!ar.hidden) drawOverlay(ar, canvas, tracks, { hazards, hud, demo: source.kind === "demo" });
      else ar.width = 1;
    }

    if (now - fpsT >= 500) {
      lastFps = Math.round((fpsCount * 1000) / (now - fpsT));
      fpsCount = 0;
      fpsT = now;
      if ($("tune").classList.contains("open") || window.matchMedia("(min-width: 900px)").matches) {
        drawHist();
        syncSliders();
      }
      placeWipe();
      if (recorder.active || dashcam.active) updateRec();
    }
  }

  async function startCamera(): Promise<void> {
    landErr.textContent = "";
    stopSource();
    const id = session;
    try {
      await camera.start({ facing: "environment" });
      if (session !== id) return;
      source = camera.asSource();
      watchVideoFrames(vid);
      pipeline.resetTemporal();
      enterApp();
    } catch (e) {
      if (session !== id) return;
      goHome();
      landErr.textContent = t("cameraFail", { err: formatCameraError(e) });
    }
  }

  async function startDemo(id: DemoId): Promise<void> {
    stopSource();
    demo.setScene(id);
    demo.tick(performance.now());
    source = demo.asSource();
    voice.setSuppressed(true); // voice alerts OFF in simulation
    demoT0 = performance.now();
    speed.setDemo(id, 0);
    route.resetDemo();
    pipeline.resetTemporal();
    enterApp();
  }

  async function startFogPhoto(): Promise<void> {
    landErr.textContent = "";
    stopSource();
    const id = session;
    try {
      const media = await loadFoggyRoadPhoto();
      if (id !== session) return media.stop();
      source = media;
      pipeline.resetTemporal();
      enterApp();
    } catch (e) {
      if (session !== id) return;
      goHome();
      landErr.textContent = e instanceof Error ? e.message : String(e);
    }
  }

  async function onFile(): Promise<void> {
    const f = fileIn.files?.[0];
    fileIn.value = "";
    if (!f) return;
    landErr.textContent = "";
    const id = session;
    try {
      classifyMediaFile(f);
      const media = await loadMediaFile(f, vid);
      if (id !== session) {
        media.stop();
        return;
      }
      stopSource();
      source = media;
      if (media.element instanceof HTMLVideoElement) watchVideoFrames(media.element);
      pipeline.resetTemporal();
      enterApp();
    } catch (e) {
      if (session !== id) return;
      const message = e instanceof Error ? e.message : String(e);
      if (source) toast(message);
      else landErr.textContent = message;
    }
  }

  function applyRoadZoom(): void {
    canvas.style.transformOrigin = "50% 42%";
    canvas.style.transform = source && digitalZoom !== 1 ? `scale(${digitalZoom})` : "";
    const chip = document.getElementById("btnRoadZoomChip");
    if (chip) {
      chip.classList.toggle("on", roadZoom);
      chip.setAttribute("aria-pressed", String(roadZoom));
      chip.textContent = `Road ${digitalZoom.toFixed(1).replace(/\.0$/, "")}×`;
    }
    $("btnRoadZoom").textContent = roadZoom ? t("roadZoomOff") : t("roadZoom");
    $("btnRoadZoom").classList.toggle("on", roadZoom);
    const desk = document.getElementById("btnRoadZoomDesk");
    if (desk) { desk.textContent = roadZoom ? t("roadZoomOff") : t("roadZoom"); desk.classList.toggle("on", roadZoom); }
  }

  function enterApp(): void {
    landing.classList.add("hidden");
    app.classList.remove("hidden");
    if (hazards) copilot.startMl();
    copilot.hazardsOn = hazards;
    if (roadZoom) digitalZoom = 1.8;
    updateCamTools();
    applyRoadZoom();
    closeSheets();
    compare = true;
    lastProgress = performance.now();
    suite.onCockpitEnter();
    syncSimBanner();
    syncUi();
    bumpIdle();
    void acquireWake();
  }

  function goHome(): void {
    stopSource();
    app.classList.add("hidden");
    landing.classList.remove("hidden");
    closeSheets();
    suite.onHome();
    releaseWake();
    voice.cancel();
    syncSimBanner();
  }

  /** Exit simulation: stop the demo source and return home. */
  function exitDemo(): void {
    if (source?.kind !== "demo") return;
    voice.cancel();
    goHome(); // stops source, shows landing, hides the SIMULATION banner
    toast("Simulation ended");
  }

  /**
   * Persistent SIMULATION banner. #simBanner / #btnExitDemo live in
   * index.html (may be absent): wire defensively, re-queried every call so
   * the banner is re-asserted for as long as a demo source is running.
   */
  function syncSimBanner(): void {
    const demoOn = source?.kind === "demo";
    voice.setSuppressed(demoOn);
    const banner = document.getElementById("simBanner");
    if (banner) {
      banner.classList.toggle("hidden", !demoOn);
      if (demoOn) {
        banner.removeAttribute("hidden");
        banner.setAttribute("aria-hidden", "false");
        if (!banner.textContent?.trim()) {
          banner.textContent = "SIMULATION — demo scene, not live. Speed and route are simulated.";
        }
      } else {
        banner.setAttribute("aria-hidden", "true");
      }
    }
    const btn = document.getElementById("btnExitDemo") as HTMLButtonElement | null;
    if (btn) {
      if (!btn.dataset.simWired) {
        btn.dataset.simWired = "1";
        btn.addEventListener("click", exitDemo);
      }
      // Only toggle the button itself when it sits outside the banner;
      // inside it, the banner's visibility already governs it.
      if (!banner || !banner.contains(btn)) btn.classList.toggle("hidden", !demoOn);
    }
  }

  function stopSource(): void {
    session++;
    cameraTime = -1;
    videoTick = "";
    lastProgress = 0;
    frameWatchGen++;
    renderFailedAt = 0;
    if (preset === "auto") params = autoTarget(0.4, 0.4, 0.1, params.scale);
    gpsRequested = false;
    copilot.reset();
    ar.hidden = true;
    ar.width = 1;
    voice.cancel();
    lastIntel = -Infinity;
    $("alertBanner").classList.add("hidden");
    recorder.abort();
    dashcam.abort();
    resetRecordingUi();
    source?.stop();
    source = null;
    camera.stop();
    speed.clear();
    routeOn = false;
    route.setEnabled(false);
    tracks = [];
    syncSimBanner();
  }

  function resetRecordingUi(): void {
    $("btnDash").classList.remove("on");
    $("btnDashDesk").classList.remove("on");
    $("btnDash").textContent = t("dashcam");
    $("btnDashDesk").textContent = t("dashcam");
    $("btnRec").classList.remove("on");
    $("btnRec").textContent = t("record");
    $("recPill").classList.add("hidden");
    $("recTime").textContent = "0:00";
  }

  function setPreset(id: PresetId): void {
    preset = id;
    if (id === "auto") {
      const st = pipeline.getStats();
      params = autoTarget(st.haze, st.luma, st.highlight, params.scale);
    } else if (id !== "custom") {
      const scale = params.scale;
      params = { ...cloneParams(PRESETS[id]), scale };
    }
    persist();
    syncUi();
    bumpIdle();
  }

  function buildPresets(): void {
    for (const hostId of ["presets", "railPresets"]) {
      const host = $(hostId);
      host.innerHTML = "";
      PRESET_META.forEach((m) => {
        const b = document.createElement("button");
        b.textContent = presetLabel(m.id);
        b.title = m.hint;
        if (m.id === "focus") b.dataset.hint = pipeline instanceof BasicPipeline ? "Local contrast · basic mode" : "Continuous edges · natural colour";
        if (m.id === "beam") b.dataset.hint = m.hint;
        b.dataset.preset = m.id;
        b.dataset.testid = (hostId === "presets" ? "preset-" : "rail-preset-") + m.id;
        b.addEventListener("click", () => {
          setPreset(m.id);
          closeSheets();
        });
        host.appendChild(b);
      });
    }
  }

  function buildSliders(): void {
    for (const hostId of ["sliders", "railSliders"]) {
      const host = $(hostId);
      host.innerHTML = "";
      TUNE_META.forEach((d) => {
        if (pipeline instanceof BasicPipeline && d.k === "sharp") return;
        const lab = document.createElement("label");
        const name = document.createElement("span");
        name.dataset.tuneName = d.k;
        name.textContent = t("tune_" + d.k);
        const val = document.createElement("span");
        val.className = "v";
        val.dataset.val = d.k;
        const inp = document.createElement("input");
        inp.type = "range";
        inp.min = String(d.min);
        inp.max = String(d.max);
        inp.step = String(d.step);
        inp.dataset.tune = d.k;
        inp.addEventListener("input", () => {
          params[d.k] = parseFloat(inp.value);
          params = syncSliderTune(params, d.k);
          preset = "custom";
          persist();
          syncUi();
        });
        lab.append(name, val, inp);
        host.appendChild(lab);
      });
    }
  }

  function syncUi(): void {
    document.querySelectorAll<HTMLButtonElement>("[data-preset]").forEach((b) => {
      b.classList.toggle("on", b.dataset.preset === preset);
      b.setAttribute("aria-pressed", String(b.dataset.preset === preset));
    });
    const modeLabel = preset === "custom" ? t("custom") : presetLabel(preset);
    $("btnMode").textContent = preset === "beam" ? t("nightBeamShort") : modeLabel;
    $("btnMode").setAttribute("aria-label", "Change filter. Current filter " + modeLabel);
    document.querySelectorAll<HTMLButtonElement>("[data-preset]").forEach((b) => {
      const id = b.dataset.preset as PresetId | undefined;
      if (id && id !== "custom") b.textContent = presetLabel(id);
    });
    $("btnCompare").classList.toggle("on", compare);
    $("btnCompareDesk").classList.toggle("on", compare);
    for (const [id, on] of [["btnCompare", compare], ["btnCompareDesk", compare], ["btnVoice", voice.enabled], ["btnVoiceDesk", voice.enabled], ["btnHud", hud], ["btnHudDesk", hud], ["btnRoute", routeOn], ["btnRouteDesk", routeOn]] as const) {
      $(id).setAttribute("aria-pressed", String(on));
    }
    for (const id of ["btnHazard", "btnHazardDesk"]) {
      $(id).setAttribute("aria-pressed", String(hazards));
    }
    $("btnHazard").classList.toggle("on", hazards);
    $("btnHazardDesk").classList.toggle("on", hazards);
    $("btnVoice").classList.toggle("on", voice.enabled);
    $("btnVoiceDesk").classList.toggle("on", voice.enabled);
    const simVoice = source?.kind === "demo";
    $("btnVoice").textContent = simVoice ? "Voice off · SIM" : voice.enabled ? t("mute") : t("voice");
    $("btnVoiceDesk").textContent = simVoice ? "Voice off · SIM" : voice.enabled ? t("mute") : t("voice");
    $("btnVoice").title = simVoice ? "Voice alerts are off in simulation" : "";
    $("btnVoiceDesk").title = simVoice ? "Voice alerts are off in simulation" : "";
    $("btnHazard").textContent = t("hazard");
    $("btnHazardDesk").textContent = t("hazard");
    $("btnHud").textContent = t("hud");
    $("btnHudDesk").textContent = t("hud");
    $("btnCompare").textContent = t("compare");
    $("compareUi").querySelector<HTMLElement>(".enh")!.textContent = preset === "off" || holdOriginal ? "ORIGINAL" : "DEHAZED";
    $("compareUi").querySelector<HTMLElement>(".raw")!.textContent = "ORIGINAL";
    $("btnCompareDesk").textContent = t("compare");
    $("btnMore").textContent = t("more");
    applyRoadZoom();
    $("btnDash").textContent = dashcam.active ? t("stopDashcam") : t("dashcam");
    $("btnDashDesk").textContent = dashcam.active ? t("stopDashcam") : t("dashcam");
    $("btnRec").textContent = recorder.active ? t("stop") : t("record");
    $("btnHud").classList.toggle("on", hud);
    $("btnHudDesk").classList.toggle("on", hud);
    $("btnRoute").classList.toggle("on", routeOn || source?.kind === "demo");
    $("btnRouteDesk").classList.toggle("on", routeOn || source?.kind === "demo");
    $("compareUi").classList.toggle("hidden", !compare || holdOriginal);
    const pct = Math.round(strength * 100);
    const strengthInp = document.getElementById("strength") as HTMLInputElement | null;
    const strengthDesk = document.getElementById("strengthDesk") as HTMLInputElement | null;
    if (strengthInp) strengthInp.value = String(pct);
    if (strengthDesk) strengthDesk.value = String(pct);
    const strengthVal = document.getElementById("strengthVal");
    const strengthDeskVal = document.getElementById("strengthDeskVal");
    if (strengthVal) strengthVal.textContent = `${pct}%`;
    if (strengthDeskVal) strengthDeskVal.textContent = `${pct}%`;
    $("btnHold")?.classList.toggle("on", holdOriginal);
    $("btnHoldDesk")?.classList.toggle("on", holdOriginal);
    app.classList.toggle("hud", hud);
    app.classList.toggle("route-on", source?.kind === "demo" || routeOn);
    syncSimBanner();
    updateRoutePill();
    syncSliders();
    placeWipe();
  }

  function syncSliders(): void {
    TUNE_KEYS.forEach((k) => {
      const inp = document.querySelector<HTMLInputElement>(`input[data-tune="${k}"]`);
      const val = document.querySelector<HTMLElement>(`[data-val="${k}"]`);
      const name = document.querySelector<HTMLElement>(`[data-tune-name="${k}"]`);
      if (inp) inp.value = String(params[k]);
      if (val) val.textContent = params[k].toFixed(2);
      if (name) name.textContent = t("tune_" + k);
    });
    document.querySelectorAll<HTMLElement>("[data-tune-name]").forEach((el) => {
      const key = el.dataset.tuneName;
      if (key) el.textContent = t("tune_" + key);
    });
  }

  function toggleRoute(): void {
    if (!source || source.kind === "demo") {
      toast(source?.kind === "demo" ? "SIMULATED route — not live" : t("demoRouteRunning"));
      bumpIdle();
      return;
    }
    routeOn = !routeOn;
    route.setEnabled(routeOn);
    if (routeOn) {
      speed.startGps();
      lastRouteFetch = 0;
      toast(t("routeOnToast"));
    } else {
      if (!gpsRequested) speed.clear();
      toast(t("routeOffToast"));
    }
    syncUi();
    bumpIdle();
  }

  function updateRoutePill(): void {
    const pill = $("routePill");
    const show = !!source && (source.kind === "demo" || routeOn);
    pill.classList.toggle("hidden", !show);
    if (!show) {
      $("railRoute").textContent = t("routeIdle");
      return;
    }
    const reading = route.reading;
    pill.textContent =
      reading.status === "demo" || source?.kind === "demo"
        ? "SIMULATED · ~sim " + reading.label
        : reading.label || t("checkingRoute");
    pill.classList.toggle("demo", reading.status === "demo");
    pill.classList.toggle("offline", reading.status === "offline");
    pill.classList.toggle("heading", reading.status === "heading");
    const railRoute = document.getElementById("railRoute");
    if (railRoute) {
      railRoute.textContent = show
        ? pill.textContent
        : source?.kind === "demo"
          ? t("demoRouteIdle")
          : t("routeIdle");
    }
  }

  function updateTelemetry(): void {
    syncSimBanner(); // persistent for the whole simulation
    const sim = source?.kind === "demo";
    const mode = sim ? "SIMULATION" : preset === "off" ? "RAW" : pipeline instanceof BasicPipeline ? "BASIC" : "FILTER";
    $("condLabel").textContent = mode;
    const modelText =
      copilot.aiStatus === "ml"
        ? "Labels · beta"
        : copilot.aiStatus === "loading"
          ? "Loading labels… Basic cues"
          : copilot.aiStatus === "offline"
            ? "Basic cues · CV"
            : "Basic cues · CV";
    const statusLabel = sourceStatusLabel();
    $("visLabel").textContent = hazards ? modelText : statusLabel;
    $("visLabel").title = $("visLabel").textContent;
    const spd = speed.speedKmh;
    $("speedNow").textContent = spd == null ? (sim ? "~sim --" : "GPS") : sim ? `~sim ${spd}` : String(spd);
    $("speedPill").querySelector<HTMLElement>(".unit")!.hidden = spd == null;
    $("railCond").textContent = mode;
    $("railVis").textContent = statusLabel;
    $("railSpeed").textContent = sim ? `~sim ${spd == null ? "--" : spd} km/h (SIMULATED)` : `${spd == null ? "--" : spd} km/h`;
    $("railSafe").textContent = sim
      ? "SIMULATED — speed and route are not real"
      : source?.kind === "image"
        ? "Photo estimates only"
        : source?.kind === "video"
          ? "Video estimates only"
          : "Camera estimates only";
    const log = $("hazardLog");
    const rows = hazards
      ? tracks.map((tr) => (sim ? "SIM · " : "") + displayHazard(tr.alert || tr.label)).filter(Boolean)
      : [];
    log.innerHTML = rows.length
      ? rows.slice(0, 6).map((row) => `<li>${row.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] ?? c))}</li>`).join("")
      : `<li>${hazards ? (copilot.aiStatus === "ml" ? "No labels" : modelText) : "Detection off"}</li>`;
    const dot = $("aiDot");
    dot.hidden = !hazards;
    dot.className = "ai-dot " + copilot.aiStatus;
    dot.title = modelText;
    dot.setAttribute("aria-label", modelText);
    dot.dataset.status = copilot.aiStatus;
    const alerts = tracks.map((t) => t.alert).filter((a): a is string => !!a);
    const banner = $("alertBanner");
    if (hazards && alerts.length) {
      banner.textContent = (sim ? "SIMULATION · " : "") + displayHazard(alerts[0]);
      banner.classList.remove("hidden");
    } else {
      banner.classList.add("hidden");
    }
  }

  function maybeSpeak(): void {
    if (source?.kind === "demo") return; // voice alerts OFF in simulation
    const alerts = tracks.map((t) => t.alert).filter((a): a is string => !!a);
    const phrase = phraseFor({
      condition: visibility.condition,
      prevCondition,
      alerts,
    });
    if (phrase && hazards && copilot.aiStatus === "ml") voice.speak(phrase);
    prevCondition = visibility.condition;
  }

  function drawHist(): void {
    paintHist(hist);
    const desk = document.getElementById("histDesk") as HTMLCanvasElement | null;
    if (desk) paintHist(desk);
  }

  function paintHist(target: HTMLCanvasElement): void {
    const ctx = target.getContext("2d");
    if (!ctx) return;
    const bins = pipeline.getStats().hist;
    const w = target.width;
    const h = target.height;
    ctx.fillStyle = "#05080c";
    ctx.fillRect(0, 0, w, h);
    let max = 1;
    for (let i = 0; i < bins.length; i++) max = Math.max(max, bins[i]);
    const bw = w / bins.length;
    ctx.fillStyle = "#38bdf8";
    for (let i = 0; i < bins.length; i++) {
      const bh = (bins[i] / max) * (h - 4);
      ctx.fillRect(i * bw, h - bh, Math.max(1, bw - 0.5), bh);
    }
  }

  // object-fit: cover crops wide video in portrait. Convert the handle
  // position from screen coordinates to the visible part of the texture.
  function imageSplit(): number {
    if (!compare) return split;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(rect.width, rect.height * canvas.width / Math.max(1, canvas.height));
    return width ? 0.5 + (split - 0.5) * rect.width / width : split;
  }

  function placeWipe(): void {
    wipe.style.left = `${split * 100}%`;
  }

  function moveSplit(clientX: number): void {
    const r = canvas.getBoundingClientRect();
    let x = (clientX - r.left) / Math.max(1, r.width);
    if (hud) x = 1 - x;
    split = clamp(x, 0.04, 0.96);
    placeWipe();
  }

  function onPtrDown(e: PointerEvent): void {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch0 = Math.hypot(a.x - b.x, a.y - b.y);
      zoom0 = camera.caps.zoom ? camera.zoom : digitalZoom;
    }
    bumpIdle();
  }

  function onPtrMove(e: PointerEvent): void {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2 && pinch0 > 0) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      void setZoom(zoom0 * (d / pinch0));
    }
  }

  function onPtrUp(e: PointerEvent): void {
    const start = pointers.get(e.pointerId);
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch0 = 0;
    if (start && pointers.size === 0) {
      const moved = Math.hypot(e.clientX - start.x, e.clientY - start.y);
      if (moved < 10 && !draggingWipe) bumpIdle();
    }
  }

  async function setZoom(v: number): Promise<void> {
    if (source?.kind === "camera" && camera.caps.zoom) {
      await camera.setZoom(v);
      $<HTMLInputElement>("zoom").value = String(camera.zoom);
    } else {
      digitalZoom = clamp(v, 1, 3);
      roadZoom = digitalZoom >= 1.5;
      applyRoadZoom();
      $<HTMLInputElement>("zoom").value = String(digitalZoom);
    }
  }

  function updateCamTools(): void {
    const cam = source?.kind === "camera";
    $("camTools").classList.toggle("hidden", !cam);
    $("btnSwitch").hidden = !cam;
    $("btnTorch").hidden = !(cam && camera.caps.torch);
    const zoomWrap = $("zoomWrap");
    if (cam) {
      zoomWrap.classList.remove("hidden");
      const z = $<HTMLInputElement>("zoom");
      if (camera.caps.zoom) {
        z.min = String(camera.caps.zoom.min);
        z.max = String(camera.caps.zoom.max);
        z.step = String(camera.caps.zoom.step);
        z.value = String(camera.zoom);
      } else {
        z.min = "1";
        z.max = "3";
        z.step = "0.05";
        z.value = String(digitalZoom);
      }
    } else {
      zoomWrap.classList.add("hidden");
      // Keep digital/road zoom for photo & video sources.
      applyRoadZoom();
    }
  }

  async function switchCam(): Promise<void> {
    const id = session;
    const prevDeviceId = camera.deviceId;
    const prevFacing = camera.facing;
    try {
      await camera.cycleCamera();
      if (session !== id) return;
      copilot.reset();
      if (hazards) copilot.startMl();
      tracks = [];
      source = camera.asSource();
      watchVideoFrames(vid);
      pipeline.resetTemporal();
      updateCamTools();
    } catch (e) {
      if (session !== id) return;
      toast(formatCameraError(e));
      try {
        await camera.start(prevDeviceId ? { deviceId: prevDeviceId } : { facing: prevFacing });
        if (session !== id) return;
        source = camera.asSource();
        watchVideoFrames(vid);
        pipeline.resetTemporal();
        updateCamTools();
      } catch (restoreError) {
        if (session !== id) return;
        goHome();
        landErr.textContent = formatCameraError(restoreError);
      }
    }
  }

  async function toggleTorch(): Promise<void> {
    try {
      await camera.setTorch(!camera.torchOn);
      $("btnTorch").classList.toggle("on", camera.torchOn);
    } catch {
      toast(t("torchMissing"));
    }
  }

  async function takeSnap(side: boolean): Promise<void> {
    if (!source) return;
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      if (side) await snapshotSideBySide(source.element, canvas, `raahvue-compare-${stamp}.png`);
      else await snapshotCanvas(canvas, `raahvue-${stamp}.png`);
      toast(side ? t("savedCompare") : t("savedSnap"));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
    bumpIdle();
  }

  async function toggleRec(): Promise<void> {
    try {
      if (!recorder.active) {
        if (dashcam.active) {
          try {
            await dashcam.stop();
          } catch {
            dashcam.abort();
          }
          resetRecordingUi();
        }
        recorder.start(canvas);
        $("btnRec").classList.add("on");
        $("btnRec").textContent = t("stop");
        $("recPill").classList.remove("hidden");
        toast(t("recording"));
      } else {
        const blob = await recorder.stop();
        const ext = blob.type.includes("mp4") ? "mp4" : "webm";
        downloadBlob(blob, `raahvue-${Date.now()}.${ext}`);
        resetRecordingUi();
        toast(t("savedRec"));
      }
    } catch (e) {
      recorder.abort();
      resetRecordingUi();
      toast(e instanceof Error ? e.message : String(e));
    }
    bumpIdle();
  }

  async function toggleDashcam(): Promise<void> {
    if (!source) {
      toast(t("dashcamNeed"));
      return;
    }
    try {
      if (!dashcam.active) {
        if (recorder.active) {
          try {
            const blob = await recorder.stop();
            const ext = blob.type.includes("mp4") ? "mp4" : "webm";
            downloadBlob(blob, `raahvue-${Date.now()}.${ext}`);
          } catch {
            recorder.abort();
          }
          resetRecordingUi();
        }
        dashcam.start(canvas, () => ({
          speedKmh: speed.speedKmh,
          visibility: visibility.visibilityLabel,
          condition: source?.kind === "demo" ? "SIMULATED" : "Image",
        }));
        $("btnDash").classList.add("on");
        $("btnDashDesk").classList.add("on");
        $("btnDash").textContent = t("stopDashcam");
        $("btnDashDesk").textContent = t("stopDashcam");
        $("recPill").classList.remove("hidden");
        toast(t("dashcamOn"));
      } else {
        await dashcam.stop();
        resetRecordingUi();
        toast(t("dashcamSaved"));
      }
    } catch (e) {
      dashcam.abort();
      resetRecordingUi();
      toast(e instanceof Error ? e.message : t("dashcamFail"));
    }
    bumpIdle();
  }

  function updateRec(): void {
    const started = dashcam.active ? dashcam.startedAt : recorder.startedAt;
    const s = Math.floor((performance.now() - started) / 1000);
    $("recTime").textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }

  function sourceStatusLabel(): string {
    const label = visibility.visibilityLabel;
    if (label === "Waiting") return label;
    if (source?.kind === "image") return label === "Camera" ? "Photo" : `Photo · ${label}`;
    if (source?.kind === "video") return label === "Camera" ? "Video" : `Video · ${label}`;
    if (source?.kind === "demo") return label === "Camera" ? "Demo" : label;
    return label;
  }

  function presetLabel(id: PresetId): string {
    const keys: Record<string, string> = {
      focus: "raahFocus",
      auto: "smartAuto",
      light: "lightFog",
      dense: "denseFogMode",
      beam: "nightBeam",
      night: "nightBoost",
      rain: "rainGlare",
      lane: "laneAssist",
      amber: "amberNight",
      off: "off",
    };
    return t(keys[id] ?? "smartAuto");
  }

  function openAbout(fromLand: boolean): void {
    if (fromLand || app.classList.contains("hidden")) {
      landing.classList.add("hidden");
      app.classList.remove("hidden");
    }
    document.body.classList.toggle("info-only", !source);
    app.classList.add("sheet-open");
    openSheet("about");
  }

  function openSheet(id: (typeof SHEETS)[number]): void {
    SHEETS.forEach((s) => $(s).classList.toggle("open", s === id));
    $("sheetBackdrop").classList.remove("hidden");
    app.classList.add("sheet-open");
    bumpIdle();
    if (id === "tune") {
      drawHist();
      syncSliders();
    }
  }

  function dismissSheets(): void {
    SHEETS.forEach((s) => $(s).classList.remove("open"));
    $("sheetBackdrop").classList.add("hidden");
    app.classList.remove("sheet-open");
    document.body.classList.remove("info-only");
  }

  function closeSheets(): void {
    const restoreHome = !source && document.body.classList.contains("info-only");
    dismissSheets();
    if (!source && suite.view === "cockpit") {
      app.classList.add("hidden");
      landing.classList.remove("hidden");
      suite.onHome();
    } else if (!source && suite.view !== "cockpit") {
      app.classList.add("hidden");
      suite.setView(suite.view);
    } else if (restoreHome && !source) {
      app.classList.add("hidden");
      landing.classList.remove("hidden");
    }
  }

  function syncChromeHeight(): void {
    const chrome = document.getElementById("chrome");
    if (!chrome || chrome.offsetHeight < 8) return;
    document.documentElement.style.setProperty("--chrome-h", `${chrome.offsetHeight}px`);
    const tabs = document.getElementById("pillTabs");
    if (tabs && tabs.offsetHeight >= 8) {
      document.documentElement.style.setProperty("--tabs-h", `${tabs.offsetHeight}px`);
    }
  }

  function bumpIdle(): void {
    app.classList.remove("idle");
    window.clearTimeout(idleTimer);
    idleTimer = window.setTimeout(() => {
      const sheetOpen = SHEETS.some((s) => $(s).classList.contains("open"));
      if (source?.kind !== "camera" && !sheetOpen && !draggingWipe) app.classList.add("idle");
    }, 5200);
  }

  function persist(): void {
    try {
      localStorage.setItem(
        STORE_KEY,
        JSON.stringify({ preset, p: params, split, compare, hazards, hud, strength, roadZoom }),
      );
    } catch {
      /* ignore */
    }
  }

  function restore(): void {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "null") as Saved | null;
      if (!saved) return;
      if (saved.preset && (saved.preset === "custom" || PRESET_META.some(m => m.id === saved.preset))) preset = saved.preset;
      if (saved.p) params = applyTune({ ...params, ...saved.p, beam: saved.p.beam ?? params.beam ?? 0 }, saved.preset === "custom" || saved.preset === "auto");
      if (typeof saved.split === "number") split = clamp(saved.split, 0.04, 0.96);
      if (typeof saved.compare === "boolean") compare = saved.compare;
      // Detection requires an explicit opt-in on each new visit.
      if (typeof saved.hud === "boolean") hud = saved.hud;
      if (typeof saved.strength === "number") strength = clamp(saved.strength, 0, 1);
      if (typeof saved.roadZoom === "boolean") roadZoom = saved.roadZoom;
      if (preset !== "auto" && preset !== "custom") {
        params = { ...cloneParams(PRESETS[preset]), scale: params.scale };
      }
    } catch {
      /* ignore */
    }
  }

  function toast(msg: string): void {
    toastEl.textContent = msg;
    toastEl.classList.remove("hidden");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toastEl.classList.add("hidden"), 1800);
  }

  async function acquireWake(): Promise<void> {
    try {
      if (!("wakeLock" in navigator) || document.visibilityState !== "visible") return;
      if (wakeLock && !wakeLock.released) return;
      const id = session;
      const lock = await navigator.wakeLock.request("screen");
      if (!source || id !== session || (wakeLock && !wakeLock.released)) await lock.release();
      else wakeLock = lock;
    } catch {
      /* ignore */
    }
  }

  function releaseWake(): void {
    void wakeLock?.release();
    wakeLock = null;
  }

  function exposeTestApi(): void {
    const api = {
      startDemo,
      setPreset,
      setCompare: (on: boolean) => {
        compare = on;
        syncUi();
      },
      setSplit: (v: number) => {
        split = clamp(v, 0.04, 0.96);
        placeWipe();
      },
      setHazards: (on: boolean) => {
        if (hazards !== on) toggleHazards();
      },
      setVoice: (on: boolean) => {
        if (source?.kind === "demo") voice.setSuppressed(true);
        else voice.setEnabled(on);
        syncUi();
      },
      setHud: (on: boolean) => {
        hud = on;
        syncUi();
      },
      setStrength: (v: number) => {
        strength = clamp(v, 0, 1);
        syncUi();
      },
      setHoldOriginal: (on: boolean) => {
        holdOriginal = on;
        syncUi();
      },
      startFogPhoto,
      setRoute: (on: boolean) => {
        if (source?.kind === "demo") return;
        if (routeOn !== on) toggleRoute();
      },
      setView: (view: "cockpit" | "route" | "planner") => suite.setView(view),
      forecastRoute: () => suite.setView("route"),
      toggleDashcam: () => toggleDashcam(),
      openTune: () => openSheet("tune"),
      snapshot: () => takeSnap(false),
      getState: () => ({
        preset,
        compare,
        split,
        hazards,
        hud,
        strength,
        holdOriginal,
        roadZoom,
        digitalZoom,
        voice: voice.enabled,
        params: { ...params },
        source: source?.kind ?? null,
        fps: lastFps,
        stats: pipeline.getStats(),
        gl: pipeline.metrics(),
        tracks: tracks.map((t) => ({ ...t })),
        visibility: { ...visibility },
        speedKmh: speed.speedKmh,
        speedSource: speed.source,
        aiStatus: copilot.aiStatus,
        alerts: tracks.map((t) => t.alert).filter(Boolean),
        routeOn: routeOn || source?.kind === "demo",
        route: { ...route.reading },
        gpsWatching: speed.fix != null || speed.source === "gps",
        view: suite.view,
        dashcam: dashcam.active,
        dashcamHud: dashcam.lastHud,
        routeIntel: suite.intel
          ? {
              distanceKm: suite.intel.distanceKm,
              nextClear: suite.intel.nextClearLabel,
              segments: suite.intel.segments.length,
            }
          : null,
      }),
    };
    (window as unknown as { __clearlane: typeof api }).__clearlane = api;
  }
}
