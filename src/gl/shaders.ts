export const VS_GL1 = `
attribute vec2 p;
varying vec2 v;
void main(){
  v = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

export const VS_GL2 = `#version 300 es
in vec2 p;
out vec2 v;
void main(){
  v = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

const HEAD1 = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 v;
float lum(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }
`;

const HEAD2 = `#version 300 es
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
in vec2 v;
out vec4 fragColor;
#define texture2D texture
#define gl_FragColor fragColor
float lum(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }
`;

function fs(body: string, version: 1 | 2): string {
  return (version === 2 ? HEAD2 : HEAD1) + body;
}

export const FS_ACC = `
uniform sampler2D uFrame;
uniform sampler2D uPrev;
uniform float uK;
void main(){
  vec3 f = texture2D(uFrame, v).rgb;
  vec3 a = texture2D(uPrev, v).rgb;
  float d = length(f - a);
  float k = mix(uK, 1.0, smoothstep(0.018, 0.095, d));
  gl_FragColor = vec4(mix(a, f, k), 1.0);
}
`;

export const FS_DOWN = `
uniform sampler2D uSrc;
uniform vec2 uTs;
void main(){
  float d = 0.0;
  float l = 0.0;
  for (int j = 0; j < 4; j++) {
    for (int i = 0; i < 4; i++) {
      vec2 o = (vec2(float(i), float(j)) - 1.5) * 2.0;
      vec3 c = texture2D(uSrc, v + o * uTs).rgb;
      d += min(c.r, min(c.g, c.b));
      l += lum(c);
    }
  }
  gl_FragColor = vec4(d / 16.0, l / 16.0, 0.0, 1.0);
}
`;

export const FS_DEV = `
uniform sampler2D uSrc;
uniform sampler2D uMean;
uniform vec2 uTs;
void main(){
  float s = 0.0;
  vec2 direction = vec2(0.0);
  float variation = 0.0;
  // Sixteen samples already cover an 8x8 block. Accumulate signed
  // gradients over each 2x2 group before smoothing the support field.
  for (int j = 0; j < 2; j++) {
    for (int i = 0; i < 2; i++) {
      vec2 uv = v + (vec2(float(i),float(j)) - 0.5) * 4.0 * uTs;
      float a = lum(texture2D(uSrc, uv - uTs).rgb);
      float b = lum(texture2D(uSrc, uv + vec2(uTs.x, -uTs.y)).rgb);
      float c = lum(texture2D(uSrc, uv + vec2(-uTs.x, uTs.y)).rgb);
      float d = lum(texture2D(uSrc, uv + uTs).rgb);
      vec2 grad = 0.5 * vec2(b + d - a - c, c + d - a - b);
      direction += grad;
      variation += length(grad);
      vec4 delta = vec4(a,b,c,d) - texture2D(uMean, uv).g;
      s += dot(abs(delta),vec4(1.0));
    }
  }
  // Fine noise tends to cancel. Continuous edges retain a direction.
  float support = length(direction) / (variation + 0.024);
  gl_FragColor = vec4(clamp(s * 0.25, 0.0, 1.0), support, 0.0, 1.0);
}
`;

export const FS_BLUR = `
uniform sampler2D uSrc;
uniform vec2 uDir;
void main(){
  vec4 c = texture2D(uSrc, v) * 0.2270270;
  c += texture2D(uSrc, v + uDir * 1.3846) * 0.3162162;
  c += texture2D(uSrc, v - uDir * 1.3846) * 0.3162162;
  c += texture2D(uSrc, v + uDir * 3.2308) * 0.0702703;
  c += texture2D(uSrc, v - uDir * 3.2308) * 0.0702703;
  gl_FragColor = c;
}
`;

export const FS_COPY = `
uniform sampler2D uSrc;
void main(){
  gl_FragColor = vec4(texture2D(uSrc, v).rgb, 1.0);
}
`;

export const FS_FINAL = `
uniform sampler2D uAcc;
uniform sampler2D uRaw;
uniform sampler2D uMean;
uniform sampler2D uWide;
uniform sampler2D uDev;
uniform vec2 uTs;
uniform vec3 uAir;
uniform float uA;
uniform float p_focus;
uniform float p_omega;
uniform float p_cgain;
uniform float p_flat;
uniform float p_dn;
uniform float p_edge;
uniform float p_mono;
uniform float p_glare;
uniform float p_shadow;
uniform float p_sharp;
uniform float p_warm;
uniform float p_beam;
uniform float uCompare;
uniform float uSplit;
uniform float uLineW;
uniform float uOff;
uniform float uStr;
uniform vec2 uWindow;

float L(vec2 o){ return lum(texture2D(uAcc, v + o * uTs).rgb); }

void main(){
  if (uCompare > 0.5) {
    if (abs(v.x - uSplit) < uLineW) {
      gl_FragColor = vec4(1.0, 0.78, 0.18, 1.0);
      return;
    }
    if (v.x < uSplit) {
      gl_FragColor = vec4(texture2D(uRaw, v).rgb, 1.0);
      return;
    }
  }

  vec3 raw = texture2D(uAcc, v).rgb;
  if (uOff > 0.5) {
    gl_FragColor = vec4(texture2D(uRaw, v).rgb, 1.0);
    return;
  }

  vec4 field = texture2D(uDev, v);
  float dev = field.r * 0.25;
  float support = field.g;
  float omega = clamp(p_omega, 0.0, 1.0);

  // Separate real directional road/lane/vehicle structure from uniform
  // fog/sky and H.264/JPEG compression blocks (low dev + low support).
  float dirEdge = smoothstep(0.16, 0.42, support) * smoothstep(0.0022, 0.009, dev);
  float texEdge = smoothstep(0.009, 0.026, dev);
  float structure = max(dirEdge, texEdge);
  float flatSky = 1.0 - structure;

  // Edge-preserving denoise: smooth out 8x8 video compression blocks and
  // sensor grain in flat fog/sky, while keeping real lanes & edges sharp.
  vec3 I = raw;
  if (p_dn > 0.001) {
    vec3 n1 =
      texture2D(uAcc, v + vec2( 1.0, 0.0) * uTs).rgb +
      texture2D(uAcc, v + vec2(-1.0, 0.0) * uTs).rgb +
      texture2D(uAcc, v + vec2( 0.0, 1.0) * uTs).rgb +
      texture2D(uAcc, v + vec2( 0.0,-1.0) * uTs).rgb;
    vec3 neighbours = n1 * 0.25;
    float isolated = 1.0 - smoothstep(0.009, 0.036, abs(lum(raw) - lum(neighbours)));
    float w1 = p_dn * (0.14 + 0.52 * isolated * flatSky);
    I = mix(raw, neighbours, clamp(w1, 0.0, 0.68));
  }
  if (flatSky > 0.15 && omega > 0.05) {
    vec3 n2 =
      texture2D(uAcc, v + vec2( 2.0, 0.0) * uTs).rgb +
      texture2D(uAcc, v + vec2(-2.0, 0.0) * uTs).rgb +
      texture2D(uAcc, v + vec2( 0.0, 2.0) * uTs).rgb +
      texture2D(uAcc, v + vec2( 0.0,-2.0) * uTs).rgb;
    float diff2 = abs(lum(I) - lum(n2 * 0.25));
    float sameTone = 1.0 - smoothstep(0.012, 0.040, diff2);
    I = mix(I, n2 * 0.25, flatSky * sameTone * 0.62 * omega);
  }

  // Multi-scale local statistics:
  // m = medium surround (~16px), w = broad veil (~64px).
  vec4 m = texture2D(uMean, v);
  vec4 w = texture2D(uWide, v);
  float Y = lum(I);
  float mean = m.g;
  float wide = w.g;

  // Distinguish real fog/headlight backscatter veil from already-crisp
  // clear indoor scenes (high dev or chroma saturation).
  float clearTex = smoothstep(0.024, 0.078, dev);
  float localSat = clamp((mean - m.r) / max(mean, 0.05), 0.0, 1.0);
  float achromatic = 1.0 - smoothstep(0.12, 0.32, localSat);
  float pxDark = min(I.r, min(I.g, I.b));
  float broadDark = max(m.r, w.r);
  float veilDark = mix(min(pxDark, m.r), min(pxDark, broadDark), 0.65);
  float veilPresent = smoothstep(0.14, 0.34, min(pxDark, broadDark));
  // Do not attenuate veil subtraction on clearTex: sharp car pillars,
  // mirrors, or treetops next to bright fog have high local dev, and
  // turning veil-cut off around them creates a bright halo.
  float fogConf = veilPresent * (0.24 + 0.76 * achromatic);

  // Protect bright lamp / headlight cores from inversion.
  float lamp = smoothstep(0.76, 0.96, Y) * smoothstep(0.025, 0.11, Y - mean);

  // Spatially varying local airlight: tracks bright sky in daytime fog AND
  // localized headlight backscatter cones in car-windshield / night fog
  // without being pulled down by dark dashboards or pitch-black skies.
  float localA = clamp(max(uA, max(mean, wide) * 1.12 + 0.10), 0.42, 0.98);
  vec3 localAir = max(clamp(uAir, vec3(0.20), vec3(1.0)), vec3(localA));

  // Local Dark-Channel veil subtraction.
  float tMin = mix(0.20, 0.58, lamp);
  float effOmega = omega * (0.28 + 0.72 * fogConf);
  float t = clamp(1.0 - effOmega * 0.94 * veilDark / localA, tMin, 1.0);
  t = mix(t, 1.0, lamp * 0.80);

  float J = mix(Y, (Y - localA) / t + localA, effOmega);
  float mJ = mix(mean, (mean - localA) / t + localA, effOmega);
  float wJ = mix(wide, (wide - localA) / t + localA, effOmega);
  float dJ = mix(dev, dev / t, effOmega);

  float lit = smoothstep(0.028, 0.15, max(mean, wide));

  // Pull down bright white fog / headlight backscatter veil directly on J
  // (rather than blurred mJ) so fog stays evenly cleared right up to dark
  // car mirrors, A-pillars, dashboards, and treetops with zero bright halo.
  float flatAmt = clamp(p_flat, 0.0, 0.8) * fogConf * (1.0 - lamp)
                * effOmega * smoothstep(0.28, 0.56, J);
  float veilPull = flatAmt * max(0.0, J - 0.35);
  float baseY = J - veilPull;

  // Multi-scale adaptive local contrast with soft edge-stopping on large
  // step transitions (mirrors/pillars/treetops) so faint fog markings get
  // full boost without bright halo overshoot.
  float inv = 0.076 / (dJ + 0.014);
  float gCap = mix(1.0, min(2.60, max(p_cgain * 0.48, 1.2)), lit * structure * (1.0 - 0.72 * clearTex));
  float g = mix(1.0, clamp(inv, 1.0, gCap), lit * structure * (0.22 + 0.78 * omega));
  g *= 1.0 + 0.24 * smoothstep(0.18, 0.50, support) * lit * structure * omega;

  float dMed = J - mJ;
  float dBroad = mJ - wJ;
  float boostMed = dMed / (1.0 + 5.5 * abs(dMed));
  float boostBroad = dBroad / (1.0 + 5.5 * abs(dBroad));
  float Yo = baseY + boostMed * (g - 1.0) + boostBroad * (0.36 * omega * fogConf * (0.25 + 0.75 * structure));

  // Directional mid-scale marking pop (5px surround) for dashed lane lines,
  // road shoulders, and guardrails — gated by structure so uniform fog &
  // asphalt grain stay clean.
  vec2 r = vec2(5.0, 0.0);
  float surround = 0.25 * (L(r) + L(-r) + L(r.yx) + L(-r.yx));
  float mid = Y - surround;
  float edgeWeight = smoothstep(0.004, 0.020, abs(mid));
  float dirBoost = 0.35 + 0.65 * smoothstep(0.15, 0.45, support);
  float markGain = (0.28 + 0.88 * omega) * lit * structure * dirBoost * (1.0 - 0.72 * clearTex);
  Yo += clamp(markGain * mid * edgeWeight / (1.0 + 5.0 * abs(mid)), -0.18, 0.24);

  // Keep flat zero-signal sky and uniform video-fog walls silky smooth.
  Yo = mix(Yo, baseY, flatSky * omega * (1.0 - lamp) * 0.52);
  // After veil removal, restore a bounded share of local contrast so
  // night-fog lanes and vehicle edges stay visible instead of going flat grey.
  Yo += fogConf * omega * structure * 0.20 * (Yo - mJ) / (1.0 + 3.8 * abs(Yo - mJ));

  // Raah Focus directional structure boost.
  if (p_focus > 0.001) {
    float focusSupport = smoothstep(0.10, 0.45, support);
    float focusGain = (1.15 + 1.85 * focusSupport) * (0.45 + omega) * (1.0 - 0.65 * clearTex);
    focusGain *= 1.0 / (1.0 + 5.0 * dJ);
    float signal = smoothstep(0.005, 0.045, abs(dMed));
    float band = dMed * focusGain * (0.12 + 0.88 * signal) / (1.0 + 10.0 * abs(dMed));
    float anchor = clamp(Yo, 0.0, 1.0) * (1.0 - clamp(Yo, 0.0, 1.0));
    float lift = lit * band * (0.35 + 2.00 * anchor) * structure;
    float room = max(0.001, lift > 0.0 ? 1.0 - clamp(Yo, 0.0, 1.0) : clamp(Yo, 0.0, 1.0));
    float lim = abs(lift) / room;
    lift /= sqrt(1.0 + lim * lim);
    Yo = mix(Yo, Yo + lift, 0.68 * p_focus);
  }

  // Gentle shadow lift and smooth highlight glare shoulder.
  Yo = clamp(Yo, 0.0, 1.15);
  Yo += p_shadow * 0.42 * Yo * (1.0 - clamp(Yo, 0.0, 1.0)) * (1.0 - clamp(Yo, 0.0, 1.0));
  Yo -= p_glare * 0.14 * clamp(Yo, 0.0, 1.0) * clamp(Yo, 0.0, 1.0) * clamp(Yo, 0.0, 1.0);

  // Night high-beam + rain-glare path. Uses the 1/16-res wide field so
  // broad white LED halos roll off without punching grey holes, while
  // red/amber traffic lamps keep their chroma.
  if (p_beam > 0.001) {
    float satBeam = (max(I.r, max(I.g, I.b)) - min(I.r, min(I.g, I.b))) / max(Y, 0.04);
    // Warm-white LEDs still read as glare; only saturated red/amber lamps are spared.
    float redAmber = smoothstep(0.12, 0.32, I.r - I.b) * smoothstep(0.18, 0.42, satBeam);
    float whiteLed = (1.0 - smoothstep(0.38, 0.68, satBeam)) * (1.0 - redAmber);
    float core = max(lamp, smoothstep(0.78, 0.94, Y));
    float halo = whiteLed * smoothstep(0.26, 0.62, Y) * (1.0 - 0.50 * core);
    // Soft highlight knee: compress bloom while keeping brighter pixels brighter.
    float knee = 0.30;
    float over = max(Yo - knee, 0.0);
    float rolled = knee + over / (1.0 + 5.6 * p_beam * halo * over);
    Yo = mix(Yo, rolled, p_beam * halo);
    float bloom = max(wide - mix(mean, wide, 0.35), 0.0);
    Yo -= p_beam * 0.16 * halo * bloom * (1.0 - core);
    // Keep lamp cores and the bloom shoulder ordered so headlights never invert.
    Yo = max(Yo, Y * mix(0.56, 0.86, core));

    // Wet windshield streaks and wet-road specular sit in the lower frame,
    // brighter than the local mean, and low-chroma. Lane paint keeps contrast.
    float roadBand = 1.0 - smoothstep(0.40, 0.76, v.y);
    float spec = whiteLed * roadBand * smoothstep(0.30, 0.64, Y) * smoothstep(0.014, 0.10, Y - mean);
    spec *= (1.0 - 0.70 * structure) * (1.0 - redAmber);
    float specOver = max(Yo - mix(mean, wide, 0.42), 0.0);
    Yo -= p_beam * 0.46 * spec * specOver / (1.0 + 2.8 * specOver);
    Yo = max(Yo, Y * 0.58);

    // Lift dark shoulders, dividers, and lane paint beside bright beams.
    // Directional pre-denoise already ran; gate lift so sensor grain and
    // indoor clearTex edges do not blotch.
    float nearBeam = smoothstep(0.12, 0.38, max(wide, mean));
    float darkPix = 1.0 - smoothstep(0.05, 0.24, Y);
    float grainSafe = 1.0 - smoothstep(0.010, 0.038, abs(Y - mean));
    float liftMask = darkPix * nearBeam * (1.0 - 0.50 * lamp) * mix(1.0, 0.52, clearTex);
    float room = max(0.0, 0.36 - Yo);
    Yo += p_beam * 0.58 * liftMask * room * (0.32 + 0.68 * grainSafe);
    float laneLift = structure * darkPix * nearBeam * (1.0 - 0.40 * clearTex);
    Yo += p_beam * 0.10 * laneLift * max(0.0, mean - Y + 0.04);
  }

  if (p_sharp > 0.001) {
    float hp = Y - 0.25 * (L(vec2(1.0, 0.0)) + L(vec2(-1.0, 0.0)) + L(vec2(0.0, 1.0)) + L(vec2(0.0, -1.0)));
    Yo += p_sharp * clamp(hp, -0.032, 0.032) * lit * structure * dirBoost * (1.0 - 0.65 * clearTex);
  }

  // Stretch washed-out fog even when the road band is dark. The old
  // bright-centre gate (uWindow.x > 0.24) switched this off on real
  // night-fog driving video, so Dense Fog barely changed the picture.
  // Keep a weaker gate for clear night scenes so sensor noise is not lifted.
  float fogStretch = smoothstep(0.28, 0.62, omega) * smoothstep(1.04, 1.35, uWindow.y);
  float stretchGate = max(smoothstep(0.24, 0.36, uWindow.x), fogStretch) * (1.0 - lamp);
  float stretchStr = smoothstep(1.05, 2.6, uWindow.y) * omega * stretchGate * 0.32;
  if (stretchStr > 0.001) {
    float sx = (Yo - uWindow.x) * min(uWindow.y, 2.0);
    float stretched = 0.42 + sx / sqrt(1.0 + 4.5 * sx * sx);
    Yo = mix(Yo, stretched, stretchStr);
  }

  // Smooth anti-blotch shadow floor: keep clear dark edges (e.g. indoor
  // wood/cabinets) from crushing into pure black ink blotches.
  float floorRatio = mix(0.20, 0.60, clearTex);
  Yo = max(Yo, Y * floorRatio);
  // Keep lamp cores at least as bright as input.
  Yo = mix(Yo, max(Yo, Y), lamp);
  Yo = clamp(Yo, 0.0, 1.0);

  // Restore natural chroma lost to the white fog veil without clipping
  // individual channels or shifting saturated lamps.
  float sat = (max(I.r, max(I.g, I.b)) - min(I.r, min(I.g, I.b))) / max(Y, 0.04);
  vec3 scaled = I * (Yo / max(Y, 0.02));
  vec3 Jrgb = clamp((I - localAir) / t + localAir, 0.0, 1.5);
  float Yj = max(lum(Jrgb), 0.02);
  vec3 restored = Jrgb * (Yo / Yj);
  float chromaMix = (0.14 + 0.32 * effOmega) * fogConf * (1.0 - p_mono) * (1.0 - 0.78 * sat) * (1.0 - lamp) * (1.0 - 0.75 * flatSky);
  vec3 K = mix(scaled, restored, chromaMix);
  float peakK = max(K.r, max(K.g, K.b));
  K *= peakK > 1.0 ? 1.0 / peakK : 1.0;
  K = max(K, vec3(0.0));
  if (p_beam > 0.001) {
    float redAmber = smoothstep(0.10, 0.28, I.r - I.b);
    vec3 keep = I * (lum(K) / max(Y, 0.02));
    K = mix(K, keep, redAmber * p_beam * 0.74);
    float peakKeep = max(K.r, max(K.g, K.b));
    K *= peakKeep > 1.0 ? 1.0 / peakKeep : 1.0;
  }
  K = mix(K, vec3(lum(K)), p_mono);

  if (p_edge > 0.001) {
    float s = 1.5;
    float tl = L(vec2(-s, s)), tc = L(vec2(0.0, s)), tr = L(vec2(s, s));
    float ml = L(vec2(-s, 0.0)), mr = L(vec2(s, 0.0));
    float bl = L(vec2(-s,-s)), bc = L(vec2(0.0,-s)), br = L(vec2(s,-s));
    float gx = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl);
    float gy = (tl + 2.0 * tc + tr) - (bl + 2.0 * bc + br);
    float mag = length(vec2(gx, gy)) * g;
    float e = smoothstep(0.07, 0.30, mag) * lit * structure;
    if (p_focus > 0.001) {
      float delta = clamp(mid * 1.4, -0.09, 0.09) * e * p_edge * step(0.0, mid * dMed);
      K += vec3(clamp(delta, -min(K.r, min(K.g, K.b)), 1.0 - max(K.r, max(K.g, K.b))));
    }
    // Amber lane-ridge glow: bright thin structures (lane paint, reflectors,
    // guardrail) in the road band only. Previously p_focus > 0 suppressed the
    // amber mix entirely, so Dense Fog (focus 0.42) never glowed. Gated by
    // structure/lit/not-lamp so fog walls, sky and lamp cores stay clean;
    // it only recolours real bright ridges, never invents markings.
    float roadBandGlow = (1.0 - smoothstep(0.52, 0.82, v.y)) * smoothstep(0.02, 0.10, v.y);
    float ridge = smoothstep(0.012, 0.055, mid) * e * roadBandGlow * (1.0 - lamp);
    K = mix(K, vec3(1.0, 0.82, 0.15), ridge * p_edge * 0.85);
  }

  if (p_warm > 0.001) {
    float Lw = lum(K);
    vec3 amber = vec3(1.0, 0.70, 0.22) * (0.35 + 0.85 * Lw);
    K = mix(K, amber, p_warm);
  }

  K = mix(texture2D(uRaw, v).rgb, clamp(K, 0.0, 1.0), clamp(uStr, 0.0, 1.0));
  gl_FragColor = vec4(clamp(K, 0.0, 1.0), 1.0);
}
`;

export function fragmentSource(body: string, version: 1 | 2): string {
  return fs(body, version);
}
