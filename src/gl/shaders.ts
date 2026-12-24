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
uniform sampler2D uDev;
uniform vec2 uTs;
uniform float uA;
uniform float p_focus;
uniform float p_omega;
uniform float p_cgain;
uniform float p_dn;
uniform float p_edge;
uniform float p_mono;
uniform float p_glare;
uniform float p_shadow;
uniform float p_sharp;
uniform float p_warm;
uniform float p_flat;
uniform float p_expo;
uniform float p_gam;
uniform float p_toon;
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
  vec3 I = raw;
  if (p_dn > 0.001) {
    vec3 n =
      texture2D(uAcc, v + vec2( 1.0, 0.0) * uTs).rgb +
      texture2D(uAcc, v + vec2(-1.0, 0.0) * uTs).rgb +
      texture2D(uAcc, v + vec2( 0.0, 1.0) * uTs).rgb +
      texture2D(uAcc, v + vec2( 0.0,-1.0) * uTs).rgb +
      texture2D(uAcc, v + vec2( 1.0, 1.0) * uTs).rgb +
      texture2D(uAcc, v + vec2(-1.0, 1.0) * uTs).rgb +
      texture2D(uAcc, v + vec2( 1.0,-1.0) * uTs).rgb +
      texture2D(uAcc, v + vec2(-1.0,-1.0) * uTs).rgb;
    vec3 neighbours = n / 8.0;
    float isolated = 1.0 - smoothstep(0.014, 0.065, abs(lum(raw) - lum(neighbours)));
    float weight = mix(p_dn * 0.46, 0.82 * isolated + 0.08, p_focus);
    I = mix(raw, neighbours, clamp(weight, 0.0, 0.9));
  }
  // Extra blur in near-uniform fog so dark-channel recovery does not
  // turn JPEG grain into crawling blocks.
  {
    vec3 n2 =
      texture2D(uAcc, v + vec2( 2.0, 0.0) * uTs).rgb +
      texture2D(uAcc, v + vec2(-2.0, 0.0) * uTs).rgb +
      texture2D(uAcc, v + vec2( 0.0, 2.0) * uTs).rgb +
      texture2D(uAcc, v + vec2( 0.0,-2.0) * uTs).rgb;
    float quiet = 1.0 - smoothstep(0.010, 0.038, texture2D(uDev, v).r * 0.25);
    I = mix(I, n2 / 4.0, quiet * 0.78 * clamp(p_omega, 0.0, 1.0));
  }

  // Keep luminance ordered through headlight glare. A peak-dependent
  // divisor used to invert bright lane paint and streetlamp cores.
  vec4 m = texture2D(uMean, v);
  float Y = lum(I);
  float mean = m.g;
  vec4 field = texture2D(uDev, v);
  float dev = field.r * 0.25;
  float lit = smoothstep(0.025, 0.18, mean);
  float g = 1.0 + (p_cgain - 1.0) * 0.34;
  float detail = Y - mean;
  float headroom = max(0.0, min(Y, 1.0 - Y));
  float local = detail / (1.0 + 12.0 * abs(detail) + 5.0 * dev);
  float amount = lit * (0.65 * p_omega + 0.82 * (g - 1.0));
  float Yo = Y + clamp(local * amount, -0.50 * headroom, 0.50 * headroom);
  // A bounded shadow lift leaves black pixels black.
  Yo += p_shadow * 0.52 * Yo * (1.0 - Yo) * (1.0 - Yo);
  // Smooth shoulder, positive slope even at full glare reduction.
  Yo -= p_glare * 0.16 * Yo * Yo * Yo;
  if (p_sharp > 0.001) {
    float hp = Y - 0.25 * (L(vec2(1.0, 0.0)) + L(vec2(-1.0, 0.0)) + L(vec2(0.0, 1.0)) + L(vec2(0.0, -1.0)));
    Yo += p_sharp * clamp(hp, -0.035, 0.035) * lit;
  }
  // Boost existing mid-scale markings, softly limiting the gain near
  // lamp cores and very dark regions. No synthetic road geometry.
  vec2 r = vec2(5.0, 0.0);
  float surround = 0.25 * (L(r) + L(-r) + L(r.yx) + L(-r.yx));
  float mid = Y - surround;
  float edgeWeight = smoothstep(0.005, 0.025, abs(mid));
  float gain = (0.35 + 0.95 * p_omega + 0.45 * (g - 1.0)) * lit;
  Yo += clamp(gain * mid * edgeWeight / (1.0 + 10.0 * abs(mid)),
              -0.32 * headroom, 0.32 * headroom);
  // Raah Focus. Use a smoothly varying gain field so the centre of a
  // stripe is enhanced with its edges even where its own gradient is zero.
  if (p_focus > 0.001) {
    float support = smoothstep(0.08, 0.44, field.g);
    float gain = (1.46 + 2.32 * support) * (0.55 + p_omega);
    gain *= 1.0 / (1.0 + 4.0 * dev);
    float delta = Y - mean;
    float signal = smoothstep(0.005, 0.055, abs(delta));
    float quiet = smoothstep(0.008, 0.035, dev);
    float band = delta * gain * (0.12 + 0.88 * signal) * (0.44 + 0.56 * quiet) / (1.0 + 12.0 * abs(delta));
    float veil = smoothstep(0.20, 0.78, m.r);
    float anchor = Y * (1.0 - Y);
    float tone = -veil * anchor * (0.28 + 0.67 * p_omega);
    // Limit spatial gain near the endpoints before applying the
    // tone curve. Very bright lamp cores retain a positive slope.
    float lift = lit * band * (0.38 + 2.56 * anchor);
    float room = max(0.001, lift > 0.0 ? 1.0 - Y : Y);
    float limit = abs(lift) / room;
    lift /= sqrt(1.0 + limit * limit);
    float focusY = Y + tone + lift;
    float fineGain = smoothstep(0.012, 0.055, abs(mid)) * sign(mid) * sign(delta);
    focusY += max(fineGain, 0.0) * clamp(mid, -0.065, 0.065) * 0.68 * lit * anchor * 4.0;
    focusY += p_shadow * 0.6 * anchor * (1.0 - Y);
    focusY -= p_glare * 0.12 * focusY * focusY * focusY;
    // Retain small-scale detail from the original processing path.
    Yo = mix(Yo, focusY, 0.85 * p_focus);
  }
  // Stretch narrow histograms without pushing the tails to white or black.
  float strength = smoothstep(1.0, 2.6, uWindow.y) * p_omega;
  float x = (Y - uWindow.x) * uWindow.y;
  float stretch = 0.38 + x / sqrt(1.0 + 4.5 * x * x);
  Yo = mix(Yo, stretch, strength * 0.84);
  // Apply bounded dark-channel recovery to luminance only. Use a
  // neighbourhood transmission so camera noise cannot set its own gain.
  // Reduce recovery for dark scenes and taper it near light sources.
  float air = max(uA, 0.18);
  float transmission = max(0.46, 1.0 - p_omega * m.r / air);
  float correction = (Y - air) * (1.0 / transmission - 1.0);
  float daylight = smoothstep(0.30, 0.68, uWindow.x);
  float confidence = (0.12 + 0.88 * daylight) * (1.0 - smoothstep(0.68, 0.96, mean));
  float bound = max(0.01, min(0.16, 0.60 * headroom));
  Yo += confidence * correction / (1.0 + abs(correction) / bound);
  // Mean flattening (preset flat): pull the local mean part-way toward
  // mid-grey so a bright fog bank and a dark verge share one readable
  // range. Bounded and lit-gated; complements, not repeats, the
  // dark-channel recovery above.
  Yo += (mix(mean, 0.42, clamp(p_flat, 0.0, 1.0)) - mean) * 0.18 * p_omega * lit;
  Yo = clamp(Yo, 0.0, 1.0);
  // Add the same delta to all channels. Preserve signal colours and
  // prevent one channel clipping before the others.
  float floorRGB = min(I.r, min(I.g, I.b));
  float peakRGB = max(I.r, max(I.g, I.b));
  vec3 K = I + vec3(clamp(Yo - Y, -floorRGB, 1.0 - peakRGB));
  K = mix(K, vec3(lum(K)), p_mono);
  // Exposure/gamma from the preset, half strength so the tuned
  // night-fog balance is lifted, not washed out. Off preset is 1/1.
  float expo = 1.0 + (p_expo - 1.0) * 0.5;
  float gam = 1.0 + (p_gam - 1.0) * 0.5;
  K = pow(clamp(K * expo, 0.0, 1.0), vec3(gam));
  if (p_toon > 0.001) {
    // Road Sketch abstraction (clean-room): soft luminance bands
    // flatten texture into readable shapes. Not object detection —
    // a vehicle stays a simplified shape from the real image.
    float yk = lum(K);
    float levels = 9.0;
    float scaled = yk * levels;
    float band = (floor(scaled) + smoothstep(0.35, 0.65, fract(scaled))) / levels;
    K = clamp(K * (band / max(yk, 0.02)), 0.0, 1.0);
    K = clamp(vec3(band) + (K - vec3(band)) * 1.15, 0.0, 1.0);
  }
  if (p_edge > 0.001 || p_toon > 0.001) {
    float s = 1.5;
    float tl = L(vec2(-s, s)), tc = L(vec2(0.0, s)), tr = L(vec2(s, s));
    float ml = L(vec2(-s, 0.0)), mr = L(vec2(s, 0.0));
    float bl = L(vec2(-s,-s)), bc = L(vec2(0.0,-s)), br = L(vec2(s,-s));
    float gx = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl);
    float gy = (tl + 2.0 * tc + tr) - (bl + 2.0 * bc + br);
    float mag = length(vec2(gx, gy)) * g;
    float e = smoothstep(0.07, 0.30, mag) * lit;
    // Keep coloured outlines exclusive to explicit assist modes.
    if (p_focus > 0.001) {
      float delta = clamp(mid * 1.6, -0.10, 0.10) * e * p_edge * step(0.0, mid * detail);
      K += vec3(clamp(delta, -min(K.r, min(K.g, K.b)), 1.0 - max(K.r, max(K.g, K.b))));
    } else {
      K = mix(K, vec3(1.0, 0.82, 0.15), e * p_edge);
    }
    if (p_toon > 0.001) {
      // Ink strong outlines; paint bright thin ridges (lane paint)
      // amber. Both come from the real image, nothing is invented.
      float ink = smoothstep(0.25, 0.60, mag) * lit * 0.7;
      K = mix(K, vec3(0.02), ink);
      float ridge = smoothstep(0.03, 0.07, mid) * lit * 0.45;
      K = mix(K, vec3(1.0, 0.82, 0.15), ridge);
    }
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
