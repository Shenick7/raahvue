# RaahVue

On-device camera contrast filters and route weather. Filters cannot recover objects obscured by fog. The camera does not measure distance or determine safe speed.

**Safety:** For passengers or dashboard-mounted phones only. Enhances visible light only — does not replace fog lights, low speed, or safe following distance.

## Features

- WebGL2 pipeline with WebGL1 fallback, bounded dark-channel recovery, adaptive local contrast, and Smart Auto scene tuning
- Dense Fog default with a live Strength slider, Before/After compare on by default, Hold for Original, and a one-tap foggy road photo test
- Night High-Beam & Rain Glare mode that rolls off oncoming LED bloom, tames wet-road specular streaks, and lifts dark shoulders and lane markings
- On-device object detection (COCO-SSD, loaded in the background) in a dedicated worker with a loading timeout
- Automotive AR corner brackets with class labels and green / amber / red proximity
- Image contrast status and optional GPS or simulated speed
- Opt-in Route Visibility Ahead hourly forecast from Open-Meteo
- Toggleable hands-free voice alerts for forecast visibility changes, with rate limiting; alerts are forecasts from hourly weather data, not measurements of the road right now
- Phone bottom thumb dock and glanceable telemetry, plus a desktop side rail
- Branding: RaahVue — A Shenick Jain Product
- Three views: Cockpit, Route & Map, and Planner
- Shareable journey card at `/share`: Stories 1080×1920 and square 1080×1080 PNGs with the route line, real distance/times when routing succeeds, and live fog/smoke/air-quality chips only when india-intel-worker readings match. Share uses the Web Share API, with Download as fallback.
- Route weather for example route presets (route inputs start empty), hourly fog forecast samples on the forecast map, and departure comparison; planner percentages are shares of route forecast samples, not probabilities
- Dashcam recording with burned-in time, speed, image status, and RAAHVUE overlay
- English UI plus installable PWA
- Keyboard on desktop: Space hold original, C compare, M voice mute, H HUD mirror
- Landing puts the real camera, foggy road photo test, and route weather first
- Live rear camera, photo/video testing, compare wipe, Pro Lab, capture, and PWA offline shell

## Run locally

```bash
npm install
npm run dev
```

Production build:

```bash
npm test  # Node 24
npm run lint
npm run build
npm run preview
```

## Attribution

Weather forecasts and geocoding use the free Open-Meteo API with no key. Road geometry uses the public OSRM router; when road routing is unavailable, distance/time are not shown and a direct corridor is used only for forecast samples. Rain radar uses the public RainViewer Weather Maps API. Map tiles come from OpenStreetMap.de, with OpenStreetMap.org and OpenStreetMap.fr as free fallbacks. Optional object detection loads the public TensorFlow.js COCO-SSD model and shows no labels if the download fails. None of these services require an API key or a paid plan. If a free endpoint is offline or rate-limited, RaahVue keeps the camera and dashcam available and uses cached or listed route data.

## Credits

Inspired by [Fog Vision](https://github.com/nsisodiya/fog-vision) by Narendra Sisodiya.

## Browser regression check

After building, run `npm install --no-save playwright`, `npx playwright install chromium`, then `node scripts/browser-check.mjs`. The test checks offline reload after installation, blocked storage, synthetic low-contrast bands in Auto, Dense Fog and Off, the raw half of Compare, demo labels and missing weather. It exercises WebGL and the CPU fallback. Synthetic contrast checks do not establish road visibility or detection accuracy.
