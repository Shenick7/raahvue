# RaahVue

Phone-first, on-device fog and night co-pilot for a dashboard-mounted phone. Enhancement, hazard brackets, visibility, safe-speed advice, and voice alerts run in the browser. Camera video stays on the device.

**Safety:** For passengers or dashboard-mounted phones only. Enhances visible light only — does not replace fog lights, low speed, or safe following distance.

## Features

- WebGL2 pipeline with WebGL1 fallback, Dark Channel Prior dehaze, and Smart Auto scene tuning
- On-device object detection (COCO-SSD, loaded in the background) with a CV fallback that never blocks the app
- Tail-light / brake-light pair tracking and oncoming high-beam lock, even when the ML model is offline
- Automotive AR corner brackets with class labels and green / amber / red proximity
- Live visibility distance, condition class, recommended safe speed, and GPS or demo speed
- Opt-in Route Visibility Ahead forecast from Open-Meteo, with a demo countdown that needs no GPS
- Toggleable hands-free voice co-pilot with rate-limited alerts
- Toggleable AR lane / road-corridor guide
- Phone bottom thumb dock and glanceable telemetry, plus a desktop side intelligence rail
- Branding: RaahVue — A Shenick Jain Product
- Four views: Cockpit, Route & Map, Planner, and Community Reports
- Route intelligence for Indian highway presets, fog prediction, live weather map, and departure comparison
- Dashcam recording with burned-in time, speed, visibility, and RAAHVUE overlay
- English, Hindi, Tamil, Telugu, and Kannada UI plus installable PWA
- Community reports stored on this device, with labeled sample highway reports and automatic expiry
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
npm run lint
npm run build
npm run preview
```

## Attribution

Weather forecasts and geocoding use the free Open-Meteo API with no key. Road geometry uses the public OSRM router, with a direct-corridor fallback. Rain radar uses the public RainViewer Weather Maps API. Map tiles come from OpenStreetMap.de, with OpenStreetMap.org and OpenStreetMap.fr as free fallbacks. Object detection loads the public TensorFlow.js COCO-SSD model and falls back to on-device CV if that download fails. None of these services require an API key or a paid plan. If a free endpoint is offline or rate-limited, RaahVue keeps the camera, hazards, and dashcam running and uses cached or listed route data.

## Credits

Inspired by [Fog Vision](https://github.com/nsisodiya/fog-vision) by Narendra Sisodiya.
