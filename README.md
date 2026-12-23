# RaahVue

On-device camera contrast filters and route weather. Filters cannot recover objects obscured by fog. The camera does not measure distance or determine safe speed.

**Safety:** For passengers or dashboard-mounted phones only. Enhances visible light only — does not replace fog lights, low speed, or safe following distance.

## Features

- WebGL2 pipeline with WebGL1 fallback, local contrast enhancement, and Smart Auto scene tuning
- On-device object detection (COCO-SSD, loaded in the background) with a CV fallback that never blocks the app
- Tail-light / brake-light pair tracking and oncoming high-beam lock, even when the ML model is offline
- Automotive AR corner brackets with class labels and green / amber / red proximity
- Image contrast status and optional GPS or simulated speed
- Opt-in Route Visibility Ahead forecast from Open-Meteo, with a demo countdown that needs no GPS
- Toggleable hands-free voice co-pilot with rate-limited alerts
- Optional fixed framing guides without lane detection
- Phone bottom thumb dock and glanceable telemetry, plus a desktop side intelligence rail
- Branding: RaahVue — A Shenick Jain Product
- Four views: Cockpit, Route & Map, Planner, and Community Reports
- Route intelligence for Indian highway presets, fog prediction, live weather map, and departure comparison
- Dashcam recording with burned-in time, speed, image status, and RAAHVUE overlay
- English UI plus installable PWA
- Personal road notes with automatic expiry and no prefilled reports
- Keyboard on desktop: Space compare, M voice mute, H HUD mirror
- Instant demo scenes with moving vehicles, brake lights, a roadside pedestrian, and changing fog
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

Weather forecasts and geocoding use the free Open-Meteo API with no key. Road geometry uses the public OSRM router, with a direct-corridor fallback. Rain radar uses the public RainViewer Weather Maps API. Map tiles come from OpenStreetMap.de, with OpenStreetMap.org and OpenStreetMap.fr as free fallbacks. Optional object detection loads the public TensorFlow.js COCO-SSD model and falls back to on-device CV if that download fails. None of these services require an API key or a paid plan. If a free endpoint is offline or rate-limited, RaahVue keeps the camera, hazards, and dashcam running and uses cached or listed route data.

## Credits

Inspired by [Fog Vision](https://github.com/nsisodiya/fog-vision) by Narendra Sisodiya.

## Browser regression check

After building, run `npm install --no-save playwright`, `npx playwright install chromium`, then `node scripts/browser-check.mjs`. The test checks offline reload after installation, blocked storage, synthetic low-contrast bands in Auto, Dense Fog and Off, the raw half of Compare, demo labels and missing weather. It exercises WebGL and the CPU fallback. Synthetic contrast checks do not establish road visibility or detection accuracy.
