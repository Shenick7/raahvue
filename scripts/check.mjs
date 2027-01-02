import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({
  resolve(specifier, context, next) {
    return next(specifier.startsWith(".") && !specifier.endsWith(".ts") ? specifier + ".ts" : specifier, context);
  }
});
const { predictFog } = await import("../src/suite/predict.ts");
const { compareDepartures } = await import("../src/suite/planner.ts");
const { refreshRouteNow, routeHourKey, roadSlice, sampleRoute, buildRouteIntel, loadRouteCache, saveRouteCache, SAME_LOCATION_ERROR, CACHE_KEY } = await import("../src/suite/routeIntel.ts");
const { SpeedSensor } = await import("../src/intel/gps.ts");
const { CameraSession } = await import("../src/sources/camera.ts");
const { RouteForecast } = await import("../src/intel/route.ts");
const now = Date.parse("2026-12-24T04:50Z");
const hours = Array.from({length: 8}, (_, i) => ({
  time: routeHourKey(now + i * 3600000, 0), visibilityM: i === 1 ? 200 : 5000, precipitation: 0
}));
const intel = { fetchedAt: now, utcOffsetSeconds: 0, distanceKm: 30, durationMin: 30, segments: [{km: 0, hours}] };
assert.equal(predictFog(null, false).kind, "unknown");
assert.match(predictFog(null, true).label, /route|GPS|forecast/i);
assert.equal(predictFog(intel, false, now).minutes, 10);
assert.equal(refreshRouteNow(intel, now + 3600000).segments[0].visibilityM, 200);
assert.equal(refreshRouteNow(intel, now + 3600000).segments[0].hours.length, 8);
const times = [5, 6].map(hour => ({hour, minute: 0}));
assert.equal(compareDepartures(intel, times, now)[1].best, true);
assert.equal(compareDepartures({...intel, weatherOffline:true}, times, now)[1].best, true);
const partial = compareDepartures(intel, [...times, {hour:4,minute:45}], now);
assert.equal(partial[2].worstVisM, null);
assert.equal(partial[2].fogRisk, null);
assert.equal(partial[2].rainChance, null);
assert.equal(partial.filter(p => p.best).length, 1);
assert.equal(partial[2].best, false);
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
const nativeFetch = globalThis.fetch.bind(globalThis);
let reply;
globalThis.fetch = () => new Promise(resolve => {reply = resolve;});
const route = new RouteForecast();
route.setEnabled(true);
const request = route.updateLive({lat:12,lon:77,heading:90,at:now},now);
route.setEnabled(false);
reply(Response.json([]));
await request;
assert.equal(route.reading.status,"idle");
globalThis.fetch = nativeFetch;
console.log("Forecast, planner, GPS, camera cancellation and route checks passed");
const {contrastWindow} = await import("../src/gl/contrast.ts");
const {autoTarget} = await import("../src/presets.ts");
// Real night-fog video regression: dark road band must still stretch,
// and Auto must dehaze hard with edge accent at high haze / low luma.
{
  const darkHist = new Uint32Array(64); darkHist[8] = 500; darkHist[12] = 500;
  assert.ok(contrastWindow(darkHist)[1] > 1.8, "dark narrow histogram stretches");
  const fogRoad = new Uint32Array(64);
  fogRoad[5] = 180;
  fogRoad[52] = 420;
  fogRoad[54] = 400;
  assert.ok(contrastWindow(fogRoad)[1] > 1.15, "fog over dark asphalt still stretches");
  const nf = autoTarget(0.65, 0.16, 0.05, 1);
  assert.ok(nf.dehaze > 0.7 && nf.omega > 0.7 && nf.shadow < 0.35, "night-fog auto tune");
  const day = autoTarget(0.1, 0.55, 0.05, 1);
  assert.ok(day.dehaze < 0.45 && day.edge === 0, "clear day stays gentle");
}
{
  const { PRESETS, PRESET_META } = await import("../src/presets.ts");
  const beam = PRESETS.beam;
  assert.equal(beam.beam, 1, "night high-beam preset enables the beam path");
  assert.ok(beam.glare >= 0.85 && beam.shadow >= 0.45 && beam.dn >= 0.7, "high-beam glare, shoulder lift, and denoise");
  assert.ok(beam.dehaze < 0.4 && beam.omega < 0.4, "high-beam mode stays off the Dense Fog dehazer");
  assert.equal(PRESETS.dense.beam, 0, "Dense Fog does not take the beam path");
  assert.ok(PRESETS.dense.edge >= 0.5 && PRESETS.dense.glare >= 0.5, "Dense Fog lane glow + glare tuned on real night-fog video");
  assert.ok(PRESETS.dense.dehaze >= 0.9 && PRESETS.dense.shadow >= 0.25, "Dense Fog dehazes hard without going darker");
  assert.equal(PRESETS.night.beam, 0, "Night Boost stays on the existing glare curve");
  const meta = PRESET_META.find((m) => m.id === "beam");
  assert.ok(meta && /High-Beam/.test(meta.label) && /Rain Glare/.test(meta.label), "beam preset label names high-beam and rain glare");
  assert.ok(PRESET_META.findIndex((m) => m.id === "beam") === PRESET_META.findIndex((m) => m.id === "dense") + 1, "beam sits beside Dense Fog");
}
const hist = new Uint32Array(64);
hist[45] = 100;
assert.equal(contrastWindow(hist)[1], 1);
hist[49] = 100;
assert.ok(contrastWindow(hist)[1] > 2);
{
  const clustered = [];
  for (let i = 0; i < 20; i++) clustered.push([78.7 + i * 0.0004, 12.79]);
  clustered.push([78.7 + 0.9, 12.79]);
  const samples = sampleRoute(clustered, 100, 9);
  assert.equal(samples.length, 9);
  assert.equal(samples[0].geomIndex, 0);
  assert.equal(samples[8].geomIndex, clustered.length - 1);
  const mid = samples[4];
  const vertexIdx = Math.round(0.5 * (clustered.length - 1));
  assert.ok(Math.abs(mid.lon - clustered[vertexIdx][0]) > 0.05, "arc-length sample is not the mid vertex index");
  assert.ok(Math.abs(mid.km - samples[8].km / 2) < 0.05, "km follows true arc length");
  for (let i = 1; i < samples.length; i++) assert.ok(samples[i].km >= samples[i - 1].km);
}

{
  globalThis.fetch = async (url) => {
    if (String(url).includes("geocoding-api.open-meteo.com")) {
      return Response.json({ results: [{ name: "Ambur", latitude: 12.79163, longitude: 78.71644, admin1: "Tamil Nadu" }] });
    }
    throw new Error("same-origin route should fail before routing");
  };
  await assert.rejects(() => buildRouteIntel("Ambur", "Ambur"), (err) => err instanceof Error && err.message === SAME_LOCATION_ERROR);
  globalThis.fetch = nativeFetch;
}

{
  const memory = new Map();
  globalThis.localStorage = {
    getItem: (k) => memory.has(k) ? memory.get(k) : null,
    setItem: (k, v) => { memory.set(k, String(v)); },
    removeItem: (k) => { memory.delete(k); },
  };
  const hourRows = (vis) => Array.from({length: 12}, (_, i) => ({
    time: routeHourKey(now + i * 3600000, 0),
    visibilityM: vis,
    weatherCode: 1,
    precipitation: 0,
    humidity: 70,
    tempC: 22,
    dewC: 16,
  }));
  const makeIntel = (origin, dest, fetchedAt, vis) => ({
    origin: { lat: origin.lat, lon: origin.lon, label: origin.label },
    destination: { lat: dest.lat, lon: dest.lon, label: dest.label },
    distanceKm: 40,
    durationMin: 50,
    geometry: [[origin.lon, origin.lat], [dest.lon, dest.lat]],
    segments: [{ km: 0, lat: origin.lat, lon: origin.lon, visibilityM: vis, weatherCode: 1, precipitation: 0, humidity: 70, tempC: 22, dewC: 16, hours: hourRows(vis), geomIndex: 0 }],
    nextClearKm: 0,
    nextClearLabel: "Clear ahead",
    fallback: false,
    weatherOffline: false,
    utcOffsetSeconds: 0,
    timezone: "UTC",
    fetchedAt,
    queryOrigin: origin.query,
    queryDestination: dest.query,
  });
  const ambur = { lat: 12.79, lon: 78.72, label: "Ambur, Tamil Nadu", query: "Hosur" };
  const blr = { lat: 12.97, lon: 77.59, label: "Bengaluru, Karnataka", query: "MysuruRoad" };
  const delhi = { lat: 28.61, lon: 77.21, label: "Delhi", query: "Noida" };
  const agra = { lat: 27.18, lon: 78.01, label: "Agra, Uttar Pradesh", query: "Mathura" };
  saveRouteCache(makeIntel(ambur, blr, now - 2 * 3600000, 1800));
  saveRouteCache(makeIntel(delhi, agra, now - 3 * 3600000, 2200));
  assert.equal(loadRouteCache({ now, offline: false }), null);
  const offlineHit = loadRouteCache({ originName: "Hosur", destName: "MysuruRoad", now, offline: true });
  assert.ok(offlineHit);
  assert.equal(offlineHit.cached, true);
  assert.equal(offlineHit.destination.label, "Bengaluru, Karnataka");
  const second = loadRouteCache({ originName: "Noida", destName: "Mathura", now, offline: true });
  assert.ok(second);
  assert.equal(second.origin.label, "Delhi");
  const stored = JSON.parse(localStorage.getItem(CACHE_KEY));
  assert.equal(stored.routes.length, 2);
  saveRouteCache(makeIntel(ambur, blr, now - 13 * 3600000, 1800));
  assert.equal(loadRouteCache({ originName: "Hosur", destName: "MysuruRoad", now, offline: true }), null);
}

{
  globalThis.window = globalThis;
  const { fetchJson } = await import("../src/suite/net.ts");
  globalThis.fetch = async () => new Response("nope", { status: 429 });
  await assert.rejects(() => fetchJson("https://example.test/rate"), /busy/);
  globalThis.fetch = async () => new Response("nope", { status: 503 });
  await assert.rejects(() => fetchJson("https://example.test/down"), /temporarily unavailable/);
  globalThis.fetch = (_url, opts) => new Promise((_, reject) => {
    opts.signal.addEventListener("abort", () => {
      const err = new Error("signal is aborted without reason");
      err.name = "AbortError";
      reject(err);
    });
  });
  await assert.rejects(() => fetchJson("https://example.test/slow", 20), /took too long/);
}

{
  const demo = new RouteForecast();
  demo.resetDemo();
  const first = demo.tickDemo(1000, 40);
  const later = demo.tickDemo(20000, 40);
  assert.equal(first.status, "demo");
  assert.equal(first.clearKm, null);
  assert.equal(later.label, first.label);
  assert.doesNotMatch(later.label, /8\.4/);

  const live = new RouteForecast();
  live.setEnabled(true);
  const rows = Array.from({length: 7}, () => ({ current: { visibility: 4000, weather_code: 1 } }));
  globalThis.fetch = async () => Response.json(rows);
  const t0 = now;
  const fix = { lat: 12.9, lon: 77.6, heading: 90, at: t0 };
  const fresh = await live.updateLive(fix, t0);
  assert.equal(fresh.status, "live");
  globalThis.fetch = async () => { throw new Error("offline"); };
  const cached = await live.updateLive({ ...fix, at: t0 + 5 * 60000 }, t0 + 5 * 60000);
  assert.equal(cached.status, "offline");
  assert.match(cached.label, /cached/);
  const tooOld = await live.updateLive({ ...fix, at: t0 + 21 * 60000 }, t0 + 21 * 60000);
  assert.equal(tooOld.status, "offline");
  assert.equal(tooOld.label.includes("cached"), false);
}

console.log("Arc-length, same-origin, cache, planner horizon, network errors and stale route cache checks passed");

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

{
  const geometry = [[0,0],[1,0],[1,1]];
  const points = sampleRoute(geometry, 222, 8);
  const [a,b] = points.slice(3,5);
  assert.ok(a.geomIndex < 1 && b.geomIndex > 1);
  const expected = [[a.lat,a.lon],[0,1],[b.lat,b.lon]];
  assert.deepEqual(roadSlice({geometry},a,b),expected);
  assert.deepEqual(roadSlice({geometry},{...a,geomIndex:1},{...b,geomIndex:1}),expected);
  assert.deepEqual(roadSlice({geometry},points[0],a),[[0,0],[a.lat,a.lon]]);
  console.log("Road bends retained between interpolated samples on new and cached routes");
}

{
  const { detectHazardsCv } = await import("../src/intel/cv.ts");
  const make = (rgb) => {
    const data = new Uint8ClampedArray(320 * 180 * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = rgb[0]; data[i + 1] = rgb[1]; data[i + 2] = rgb[2]; data[i + 3] = 255;
    }
    return { data, width: 320, height: 180 };
  };
  const paint = (img, x, y, w, h, rgb) => {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        const i = (yy * 320 + xx) * 4;
        img.data[i] = rgb[0]; img.data[i + 1] = rgb[1]; img.data[i + 2] = rgb[2];
      }
    }
  };
  const indoor = make([186, 164, 132]);
  paint(indoor, 40, 50, 28, 18, [168, 32, 36]);
  paint(indoor, 90, 52, 26, 16, [176, 28, 30]);
  paint(indoor, 180, 40, 22, 14, [240, 238, 230]);
  paint(indoor, 220, 42, 20, 12, [236, 234, 228]);
  paint(indoor, 140, 90, 18, 10, [210, 40, 48]);
  assert.equal(detectHazardsCv(indoor, 0.2).length, 0, "indoor desk lights must not fire");

  const night = make([18, 18, 20]);
  paint(night, 118, 96, 10, 7, [230, 24, 22]);
  paint(night, 148, 97, 10, 7, [228, 22, 20]);
  const nightHits = detectHazardsCv(night, 0.35);
  assert.ok(nightHits.length >= 1, "paired night tail lights still cue");
  assert.ok(nightHits.length <= 3, "overlay cues stay capped");
  assert.ok(nightHits.every((d) => d.kind === "taillight"));
  console.log("Indoor light-cue rejection and night pair checks passed");
}

{
  const { readFileSync } = await import("node:fs");
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /8\.4 km/, "no invented route placeholder");
  assert.match(html, /id="routeForm"/);
  assert.doesNotMatch(html, /onsubmit=/, "route form submits via JS handler, Enter works");
  assert.match(html, /<footer class="land-foot">[\s\S]*<\/footer>\s*<details class="more-free-tools">/, "cross-links sit after the landing footer");
  assert.match(html, /<summary>More free tools from us<\/summary>/);
  assert.doesNotMatch(html, /https:\/\/raahvue\.pages\.dev\/share">RaahVue/, "RaahVue omits its own cross-link");
  assert.match(html, /https:\/\/www\.sjtravel\.in\/trip-quote/);
  assert.match(html, /https:\/\/aikitstart\.com\/tool-finder/);
  assert.match(html, /https:\/\/darshanslot\.pages\.dev\/ttd-alerts\//);
  assert.match(html, /https:\/\/getsunseat\.pages\.dev\/golden-hour/);
  assert.match(html, /https:\/\/bharatbuild-site\.pages\.dev\/near-me/);
  assert.match(html, /https:\/\/shieldindia\.pages\.dev\/scam-checker\//);
  assert.match(html, /https:\/\/preppal-ugcnet\.pages\.dev\/exam-mode\//);
  assert.doesNotMatch(html, /rel="nofollow"|utm_/);
  assert.match(html, /Filters cannot reveal objects hidden by fog|Objects hidden by fog may remain invisible/);
  assert.match(html, /Weather data by Open-Meteo\.com/);
  const app = readFileSync(new URL("../src/app.ts", import.meta.url), "utf8");
  assert.doesNotMatch(app, /condition: "DENSE FOG",\s+visibilityLabel: "Haze: Heavy/, "no invented initial visibility");
  console.log("Honesty placeholder checks passed");
}

{
  const { samplesForKm } = await import("../src/suite/routeIntel.ts");
  const { dayLabel } = await import("../src/suite/planner.ts");
  assert.equal(samplesForKm(157), 10, "short trips keep 10 samples");
  assert.ok(samplesForKm(750) >= 24 - 1, "long trips get denser samples");
  assert.equal(samplesForKm(5000), 24, "sample count is capped");
  assert.equal(samplesForKm(NaN), 10);
  assert.equal(dayLabel("2026-12-26T05:00"), "26 Dec");
  assert.equal(dayLabel("2027-01-03T09:00"), "3 Jan");
  console.log("Route sample density and planner day labels passed");
}

{
  const { cityKey, matchMetar, matchAirQuality, matchNearbyFires, pm25Category, fogChipText } = await import("../src/suite/journeyIntel.ts");
  const { addDuration, parseDepartParam, buildJourneyCardModel, sharePageUrl } = await import("../src/suite/journeyCardModel.ts");
  assert.equal(cityKey("Bengaluru, Karnataka"), "bengaluru");
  assert.equal(cityKey("Bangalore"), "bengaluru");
  assert.equal(cityKey("New Delhi"), "delhi");
  assert.equal(pm25Category(50), "Good");
  assert.equal(pm25Category(260.8), "Poor");
  assert.equal(pm25Category(401), "Severe");
  const metar = [
    { icao: "VIDP", iata: "DEL", city: "Delhi", state: "Delhi", tempC: 19, visibKm: 2.3, wxCode: "HZ", wxLabel: "Haze", severity: "moderate", observedAtIST: "02 Jan 2027, 13:00 IST" },
    { icao: "VOBL", iata: "BLR", city: "Bengaluru", state: "Karnataka", tempC: 22, visibKm: 8, wxCode: "", wxLabel: "Clear / Fair", severity: "good", observedAtIST: "02 Jan 2027, 13:00 IST" },
  ];
  const delhiFog = matchMetar({ label: "Delhi", lat: 28.61, lon: 77.21 }, metar);
  assert.ok(delhiFog);
  assert.equal(delhiFog.iata, "DEL");
  assert.equal(delhiFog.match, "city");
  assert.match(fogChipText(delhiFog), /Haze 2.3 km/);
  const amburFog = matchMetar({ label: "Ambur, Tamil Nadu", lat: 12.79, lon: 78.72 }, metar);
  assert.equal(amburFog, null, "Ambur has no METAR city or nearby published airport in this fixture");
  const nearBlr = matchMetar({ label: "My GPS", lat: 13.05, lon: 77.62 }, metar);
  assert.ok(nearBlr);
  assert.equal(nearBlr.match, "nearest-airport");
  const aqiRows = [
    { city: "Delhi", station: "A", last_update: "02-01-2027 12:00:00", latitude: "28.61", longitude: "77.23", pollutant_id: "PM2.5", avg_value: "200" },
    { city: "Delhi", station: "B", last_update: "02-01-2027 12:00:00", latitude: "28.62", longitude: "77.22", pollutant_id: "PM2.5", avg_value: "300" },
    { city: "Delhi", station: "A", last_update: "02-01-2027 12:00:00", latitude: "28.61", longitude: "77.23", pollutant_id: "PM10", avg_value: "180" },
    { city: "Mysuru", station: "M", last_update: "02-01-2027 12:00:00", latitude: "12.30", longitude: "76.64", pollutant_id: "PM2.5", avg_value: "NA" },
  ];
  const delhiAir = matchAirQuality({ label: "Delhi", lat: 28.61, lon: 77.21 }, aqiRows);
  assert.ok(delhiAir);
  assert.equal(delhiAir.pm25, 250);
  assert.equal(delhiAir.stationCount, 2);
  assert.equal(delhiAir.category, "Poor");
  assert.equal(matchAirQuality({ label: "Agra", lat: 27.18, lon: 78.01 }, aqiRows), null);
  assert.equal(matchAirQuality({ label: "Mysuru", lat: 12.30, lon: 76.64 }, aqiRows), null, "NA PM2.5 is omitted");
  const fires = matchNearbyFires({ lat: 28.61, lon: 77.21 }, [{ lat: 28.62, lon: 77.22, state: "Delhi" }, { lat: 12.9, lon: 77.6, state: "Karnataka" }]);
  assert.ok(fires);
  assert.equal(fires.count, 1);
  assert.equal(matchNearbyFires({ lat: 8.5, lon: 76.9 }, [{ lat: 28.62, lon: 77.22, state: "Delhi" }]), null);
  assert.deepEqual(parseDepartParam("05:30"), { hour: 5, minute: 30 });
  assert.equal(parseDepartParam("25:00"), null);
  assert.deepEqual(addDuration(23, 40, 50), { hour: 0, minute: 30, dayOffset: 1 });
  assert.equal(addDuration(5, 0, 0), null);
  const route = {
    origin: { lat: 28.61, lon: 77.21, label: "Delhi" },
    destination: { lat: 27.18, lon: 78.01, label: "Agra, Uttar Pradesh" },
    distanceKm: 233.4,
    durationMin: 210,
    geometry: [[77.21, 28.61], [77.4, 28.3], [77.7, 27.9], [78.01, 27.18]],
    segments: [
      { km: 0, lat: 28.61, lon: 77.21, visibilityM: 1800, weatherCode: 1, precipitation: 0, humidity: 70, tempC: 18, dewC: 12, hours: [] },
      { km: 80, lat: 28.1, lon: 77.5, visibilityM: 900, weatherCode: 45, precipitation: 0, humidity: 90, tempC: 16, dewC: 15, hours: [] },
      { km: 160, lat: 27.6, lon: 77.8, visibilityM: 2400, weatherCode: 1, precipitation: 0, humidity: 60, tempC: 19, dewC: 11, hours: [] },
      { km: 233, lat: 27.18, lon: 78.01, visibilityM: 3000, weatherCode: 1, precipitation: 0, humidity: 55, tempC: 20, dewC: 10, hours: [] },
    ],
    nextClearKm: 0,
    nextClearLabel: "Clear ahead",
    fallback: false,
    weatherOffline: false,
    utcOffsetSeconds: 19800,
    timezone: "Asia/Kolkata",
    fetchedAt: Date.now(),
  };
  const model = buildJourneyCardModel(route, {
    origin: { fog: delhiFog, air: delhiAir, smoke: fires },
    destination: { fog: null, air: null, smoke: null },
    metar: { source: { name: "NOAA", url: "", licence: "", attribution: "Source: NOAA Aviation Weather Center (Public Domain)" }, status: "ok", stale: false, fetchedAtIST: "02 Jan 2027, 13:15 IST", sourceUpdatedAtIST: "02 Jan 2027, 13:00 IST", count: 2, data: metar },
    aqi: { source: { name: "CPCB", url: "", licence: "", attribution: "Source: Central Pollution Control Board (CPCB) via data.gov.in (GODL-India)" }, status: "ok", stale: false, fetchedAtIST: "02 Jan 2027, 12:31 IST", sourceUpdatedAtIST: "02 Jan 2027, 12:00 IST", count: 4, data: aqiRows },
    firms: { source: { name: "FIRMS", url: "", licence: "", attribution: "Source: NASA LANCE FIRMS (VIIRS NOAA-20 NRT)" }, status: "ok", stale: false, fetchedAtIST: "02 Jan 2027, 12:31 IST", sourceUpdatedAtIST: "02 Jan 2027, 02:27 IST", count: 2, data: [] },
    errors: [],
  }, { hour: 5, minute: 0 }, new Date("2027-01-02T07:51:00Z"));
  assert.equal(model.distanceText, "233 km");
  assert.equal(model.durationText, "210 min");
  assert.equal(model.departText, "5:00 AM");
  assert.equal(model.arriveText, "8:30 AM");
  assert.ok(model.originChips.length >= 2);
  assert.equal(model.destChips.length, 0);
  assert.ok(model.attribution.some((line) => /NOAA/.test(line) && /13:00 IST/.test(line)));
  assert.ok(model.notes.some((n) => /Agra/.test(n)));
  const fallbackModel = buildJourneyCardModel({ ...route, fallback: true, distanceKm: null, durationMin: null }, null, { hour: 5, minute: 0 });
  assert.equal(fallbackModel.distanceText, null);
  assert.equal(fallbackModel.durationText, null);
  assert.equal(fallbackModel.arriveText, null);
  assert.equal(fallbackModel.stops.length, 2);
  assert.equal(model.routePath.length, 4);
  assert.equal(fallbackModel.routePath.length, 0, "fallback corridor is not drawn as OSRM geometry");
  const { projectRoutePath } = await import("../src/suite/journeyCardModel.ts");
  const projected = projectRoutePath(model.routePath, { x: 0, y: 0, w: 400, h: 300 });
  assert.equal(projected.length, 4);
  assert.ok(projected[0].y < projected[3].y, "north-up projection keeps Delhi above Agra");
  assert.match(sharePageUrl("Delhi", "Agra", "05:00"), /origin=Delhi/);
  const html = (await import("node:fs")).readFileSync(new URL("../share.html", import.meta.url), "utf8");
  assert.match(html, /og:title/);
  assert.match(html, /raahvue.pages.dev\/share/);
  assert.match(html, /google-site-verification/);
  assert.match(html, /<\/main>\s*<footer class="share-foot">\s*<details class="more-free-tools">/, "share page footer follows main");
  assert.match(html, /<summary>More free tools from us<\/summary>/);
  assert.doesNotMatch(html, /https:\/\/raahvue\.pages\.dev\/share">RaahVue/, "share page omits RaahVue's own cross-link");
  assert.match(html, /https:\/\/www\.sjtravel\.in\/trip-quote/);
  assert.match(html, /https:\/\/preppal-ugcnet\.pages\.dev\/exam-mode\//);
  assert.doesNotMatch(html, /rel="nofollow"|utm_/);
  assert.match(html, /Weather samples by Open-Meteo\.com/);
  assert.match(html, /Air quality from CPCB PM2\.5 via data\.gov\.in/);
  const sitemap = (await import("node:fs")).readFileSync(new URL("../public/sitemap.xml", import.meta.url), "utf8");
  assert.match(sitemap, /https:\/\/raahvue.pages.dev\/share/);
  const headers = (await import("node:fs")).readFileSync(new URL("../public/_headers", import.meta.url), "utf8");
  assert.match(headers, /script-src [^;]*https:\/\/static\.cloudflareinsights\.com\/beacon\.min\.js/);
  assert.match(headers, /connect-src [^;]*https:\/\/cloudflareinsights\.com/);
  const indexHtml = (await import("node:fs")).readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.doesNotMatch(indexHtml, /cloudflareinsights|beacon\.min\.js/, "Cloudflare injects the analytics beacon on deploy");
  assert.doesNotMatch(html, /cloudflareinsights|beacon\.min\.js/, "share page has no manual analytics beacon");
  console.log("Journey card matching, omitted chips, and share SEO checks passed");
}
