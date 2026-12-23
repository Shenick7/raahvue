import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({
  resolve(specifier, context, next) {
    return next(specifier.startsWith(".") && !specifier.endsWith(".ts") ? specifier + ".ts" : specifier, context);
  }
});
const { predictFog } = await import("../src/suite/predict.ts");
const { compareDepartures } = await import("../src/suite/planner.ts");
const { refreshRouteNow, routeHourKey } = await import("../src/suite/routeIntel.ts");
const { SpeedSensor } = await import("../src/intel/gps.ts");
const { CameraSession } = await import("../src/sources/camera.ts");
const { RouteForecast } = await import("../src/intel/route.ts");
const now = Date.parse("2026-12-24T04:50Z");
const hours = Array.from({length: 8}, (_, i) => ({
  time: routeHourKey(now + i * 3600000, 0), visibilityM: i === 1 ? 200 : 5000, precipitation: 0
}));
const intel = { fetchedAt: now, utcOffsetSeconds: 0, distanceKm: 30, durationMin: 30, segments: [{km: 0, hours}] };
assert.equal(predictFog(null, false).kind, "unknown");
assert.match(predictFog(null, true).label, /SIMULATED/);
assert.equal(predictFog(intel, false, now).minutes, 10);
assert.equal(refreshRouteNow(intel, now + 3600000).segments[0].visibilityM, null);
const times = [5, 6].map(hour => ({hour, minute: 0}));
assert.equal(compareDepartures(intel, times, now)[1].best, true);
assert.ok(compareDepartures({...intel, weatherOffline:true}, times, now).every(p => !p.best));
assert.ok(compareDepartures(intel, [...times, {hour:4,minute:45}], now).every(p => !p.best));
let success, failure, stopped = 0;
Object.defineProperty(navigator, "geolocation", {value: {
  watchPosition(ok, bad) { success = ok; failure = bad; return 0; },
  clearWatch() { stopped++; }
}});
const sensor = new SpeedSensor();
sensor.startGps();
const pos = {coords:{latitude:12, longitude:77, speed:10}, timestamp:Date.now()};
success(pos);
assert.equal(sensor.speedKmh,36);
success({...pos,coords:{...pos.coords,speed:null}});
assert.equal(sensor.speedKmh,null);
failure({code:2});
assert.equal(sensor.fix,null);
sensor.clear();
success(pos);
assert.equal(sensor.fix,null);
assert.equal(stopped,1);
let resolveCamera;
Object.defineProperty(navigator, "mediaDevices", {value:{
  getUserMedia: () => new Promise(resolve => { resolveCamera = resolve; })
}});
const camera = new CameraSession({});
const pending = camera.start();
camera.stop();
resolveCamera({getTracks: () => [{stop: () => stopped++}]});
await assert.rejects(pending,/cancelled/);
assert.equal(stopped,2);
globalThis.window = globalThis;
let reply;
globalThis.fetch = () => new Promise(resolve => {reply = resolve;});
const route = new RouteForecast();
route.setEnabled(true);
const request = route.updateLive({lat:12,lon:77,heading:90,at:now},now);
route.setEnabled(false);
reply(Response.json([]));
await request;
assert.equal(route.reading.status,"idle");
console.log("Forecast, planner, GPS, camera cancellation and route checks passed");
const {contrastWindow} = await import("../src/gl/contrast.ts");
const {autoTarget} = await import("../src/presets.ts");
// Real night-fog video regression: dark road band must still stretch,
// and Auto must dehaze hard with edge accent at high haze / low luma.
{
  const darkHist = new Uint32Array(64); darkHist[8] = 500; darkHist[12] = 500;
  assert.ok(contrastWindow(darkHist)[1] > 1.8, "dark narrow histogram stretches");
  const nf = autoTarget(0.65, 0.16, 0.05, 1);
  assert.ok(nf.dehaze > 0.7 && nf.edge > 0.15 && nf.shadow < 0.35, "night-fog auto tune");
  const day = autoTarget(0.1, 0.55, 0.05, 1);
  assert.ok(day.dehaze < 0.35 && day.edge === 0, "clear day stays gentle");
}
const hist = new Uint32Array(64);
hist[45] = 100;
assert.equal(contrastWindow(hist)[1], 1);
hist[49] = 100;
assert.ok(contrastWindow(hist)[1] > 2);
const {loadReports} = await import("../src/suite/reports.ts");
assert.equal(loadReports().length, 0);

const { formatCameraError } = await import("../src/sources/camera.ts");
assert.match(formatCameraError(new DOMException("denied", "NotAllowedError")), /Allow camera access/);
assert.match(formatCameraError(new DOMException("denied", "PermissionDeniedError")), /upload a photo or video/);
assert.match(formatCameraError(new DOMException("missing", "NotFoundError")), /No camera was found/);
assert.match(formatCameraError(new DOMException("missing", "DevicesNotFoundError")), /upload a photo or video/);
assert.match(formatCameraError(new DOMException("busy", "NotReadableError")), /Close another app/);
assert.match(formatCameraError(new DOMException("busy", "TrackStartError")), /using the camera/);
assert.match(formatCameraError(new DOMException("bad", "OverconstrainedError")), /requested settings/);
assert.match(formatCameraError(new DOMException("insecure", "SecurityError")), /HTTPS/);

const { classifyMediaFile, isVideoFile } = await import("../src/sources/media.ts");
assert.equal(isVideoFile({ name: "clip.mp4", type: "" }), true);
assert.equal(isVideoFile({ name: "clip.MOV", type: "" }), true);
assert.equal(isVideoFile({ name: "clip.webm", type: "" }), true);
assert.equal(isVideoFile({ name: "clip.m4v", type: "" }), true);
assert.equal(isVideoFile({ name: "clip.ogg", type: "" }), true);
assert.equal(isVideoFile({ name: "clip.ogv", type: "" }), true);
assert.equal(isVideoFile({ name: "clip.mkv", type: "" }), true);
assert.equal(isVideoFile({ name: "shot.jpg", type: "" }), false);
assert.equal(classifyMediaFile({ name: "road.mp4", type: "", size: 12 }), "video");
assert.equal(classifyMediaFile({ name: "road.jpg", type: "image/jpeg", size: 12 }), "image");
assert.throws(() => classifyMediaFile({ name: "empty.mp4", type: "video/mp4", size: 0 }), /empty/);
assert.throws(() => classifyMediaFile({ name: "notes.pdf", type: "application/pdf", size: 20 }), /photo or video/);
assert.throws(() => classifyMediaFile({ name: "notes.txt", type: "text/plain", size: 20 }), /photo or video/);

const { phraseFor, voiceSupported } = await import("../src/intel/voice.ts");
assert.equal(phraseFor({ condition: "", prevCondition: "", alerts: ["POSSIBLE PEDESTRIAN LEFT"] }), "Possible pedestrian on left.");
assert.equal(phraseFor({ condition: "", prevCondition: "", alerts: ["POSSIBLE PEDESTRIAN RIGHT"] }), "Possible pedestrian on right.");
assert.equal(phraseFor({ condition: "", prevCondition: "", alerts: ["POSSIBLE PEDESTRIAN AHEAD"] }), "Possible pedestrian ahead.");
assert.equal(phraseFor({ condition: "", prevCondition: "", alerts: ["POSSIBLE FIGURE PATTERN RIGHT"] }), "Possible figure on right.");
assert.equal(phraseFor({ condition: "", prevCondition: "", alerts: ["POSSIBLE FIGURE PATTERN LEFT"] }), "Possible figure on left.");
assert.equal(phraseFor({ condition: "", prevCondition: "", alerts: ["POSSIBLE ANIMAL LEFT"] }), "Possible animal on left.");
assert.equal(phraseFor({ condition: "", prevCondition: "", alerts: ["POSSIBLE ANIMAL RIGHT"] }), "Possible animal on right.");
assert.equal(voiceSupported(), false);

const { dashcamHudBox, fitHudLine } = await import("../src/suite/dashcam.ts");
const portraitHud = dashcamHudBox(390, 844);
assert.ok(portraitHud.x >= 0);
assert.ok(portraitHud.x + portraitHud.w <= 390);
assert.ok(portraitHud.y >= 0);
assert.ok(portraitHud.y + portraitHud.h <= 844);
assert.ok(portraitHud.w < 390);
const fitted = fitHudLine("12/23/2026, 5:00:00 AM   42 km/h   Image Waiting for a very long status line", portraitHud.w - 24, (value) => value.length * 7);
assert.ok(fitted.length * 7 <= portraitHud.w - 24 || fitted.endsWith("…"));
console.log("Camera, media, voice, and dashcam HUD checks passed");
