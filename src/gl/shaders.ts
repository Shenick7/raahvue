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
uniform vec3 uAir;
uniform float uA;
uniform float p_focus;
uniform float p_omega;
uniform float p_cgain;
uniform float p_flat;
uniform float p_expo;
uniform float p_gam;
uniform float p_dn;
uniform float p_edge;
uniform float p_mono;
uniform float p_glare;
uniform float p_shadow;
uniform float p_sharp;
uniform float p_warm;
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

  // Physical dark-channel recovery of the atmospheric veil, with a
  // highlight floor so lamp cores stay brighter than their halos.
  vec4 m = texture2D(uMean, v);
  float dark = m.r;
  float mean = m.g;
  vec4 field = texture2D(uDev, v);
  float dev = field.r * 0.25;
  float support = field.g;
  float Y = lum(I);
  float A = max(uA, 0.18);
  vec3 Air = clamp(uAir, vec3(0.18), vec3(1.0));
  float omega = clamp(p_omega, 0.0, 1.0);
  float lamp = smoothstep(0.70, 0.94, Y) * smoothstep(0.015, 0.09, Y - mean);
  float tMin = mix(0.16, 0.52, lamp);
  float t = clamp(1.0 - omega * dark / A, tMin, 1.0);
  t = mix(t, 1.0, lamp * 0.78);
  vec3 Jrgb = (I - Air) / max(t, 0.16) + Air;
  float J = mix(Y, (Y - A) / max(t, 0.16) + A, omega);
  float mJ = mix(mean, (mean - A) / max(t, 0.16) + A, omega);
  float dJ = mix(dev, dev / max(t, 0.16), omega);
  float lit = smoothstep(0.025, 0.14, mean);
  // Gate on the original deviation/support. Recovered dJ grows as t
  // shrinks, which would otherwise treat uniform fog as texture and
  // amplify JPEG blocks.
  float sky = (1.0 - smoothstep(0.008, 0.034, dev))
            * (1.0 - smoothstep(0.08, 0.30, support));
  float inv = 0.075 / (dJ + 0.004);
  float gCap = mix(1.0, max(p_cgain, 1.0), lit * (1.0 - 0.96 * sky));
  float g = mix(1.0, clamp(inv, 1.0, gCap), lit * (1.0 - sky) * (0.18 + 0.82 * omega));
  g *= 1.0 + 0.22 * support * lit * (1.0 - sky) * omega;
  // Flatten bright fog toward mid-grey. Leave dark road and lamp
  // backgrounds alone so a halo cannot fall below its surround.
  float flatAmt = p_flat * lit * (1.0 - 0.70 * sky) * (1.0 - lamp) * (0.18 + 0.82 * omega)
                * smoothstep(0.30, 0.58, mJ);
  float mOut = mix(mJ, min(mJ, 0.42), flatAmt);
  float Yo = mOut + (J - mJ) * g;
  // Suppress recovered grain in near-uniform fog/sky while leaving
  // gantries, signs, vehicles, and lane edges intact.
  float grain = sky * omega * (1.0 - lamp);
  Yo = mix(Yo, mOut, grain * 0.62);
  // Local bright peaks (lamps, wet speculars) keep at least their input rank.
  Yo = mix(Yo, max(Yo, Y), lamp);
  float headroom = max(0.0, min(Yo, 1.0 - Yo));
  // A bounded shadow lift leaves black pixels black.
  Yo += p_shadow * 0.52 * Yo * (1.0 - Yo) * (1.0 - Yo);
  // Smooth shoulder, positive slope even at full glare reduction.
  Yo -= p_glare * 0.12 * Yo * Yo * Yo;
  if (p_sharp > 0.001) {
    float hp = Y - 0.25 * (L(vec2(1.0, 0.0)) + L(vec2(-1.0, 0.0)) + L(vec2(0.0, 1.0)) + L(vec2(0.0, -1.0)));
    Yo += p_sharp * clamp(hp, -0.040, 0.040) * lit * (1.0 - sky);
  }
  // Boost existing mid-scale markings, softly limiting the gain near
  // lamp cores and very dark regions. No synthetic road geometry.
  vec2 r = vec2(5.0, 0.0);
  float surround = 0.25 * (L(r) + L(-r) + L(r.yx) + L(-r.yx));
  float mid = Y - surround;
  float detail = Y - mean;
  float edgeWeight = smoothstep(0.005, 0.025, abs(mid));
  float markGain = (0.28 + 1.05 * omega + 0.35 * (g - 1.0)) * lit * (1.0 - sky);
  Yo += clamp(markGain * mid * edgeWeight / (1.0 + 10.0 * abs(mid)),
              -0.28 * max(headroom, 0.04), 0.28 * max(headroom, 0.04));
  // Raah Focus. Use a smoothly varying gain field so the centre of a
  // stripe is enhanced with its edges even where its own gradient is zero.
  if (p_focus > 0.001) {
    float focusSupport = smoothstep(0.08, 0.44, support);
    float focusGain = (1.46 + 2.32 * focusSupport) * (0.55 + omega);
    focusGain *= 1.0 / (1.0 + 4.0 * dJ);
    float delta = J - mJ;
    float signal = smoothstep(0.005, 0.055, abs(delta));
    float quiet = smoothstep(0.008, 0.035, dJ);
    float band = delta * focusGain * (0.12 + 0.88 * signal) * (0.44 + 0.56 * quiet) / (1.0 + 12.0 * abs(delta));
    float veil = smoothstep(0.20, 0.78, dark);
    float anchor = Yo * (1.0 - Yo);
    float tone = -veil * anchor * (0.22 + 0.55 * omega) * (1.0 - sky);
    // Limit spatial gain near the endpoints before applying the
    // tone curve. Very bright lamp cores retain a positive slope.
    float lift = lit * band * (0.38 + 2.56 * anchor) * (1.0 - 0.85 * sky);
    float room = max(0.001, lift > 0.0 ? 1.0 - Yo : Yo);
    float limit = abs(lift) / room;
    lift /= sqrt(1.0 + limit * limit);
    float focusY = Yo + tone + lift;
    float fineGain = smoothstep(0.012, 0.055, abs(mid)) * sign(mid) * sign(delta);
    focusY += max(fineGain, 0.0) * clamp(mid, -0.065, 0.065) * 0.68 * lit * anchor * 4.0;
    focusY += p_shadow * 0.6 * anchor * (1.0 - Yo);
    focusY -= p_glare * 0.12 * focusY * focusY * focusY;
    Yo = mix(Yo, focusY, 0.85 * p_focus);
  }
  // Stretch narrow histograms, and compressed fog cores on wide frames.
  float strength = smoothstep(1.0, 2.6, uWindow.y) * omega;
  float x = (Yo - uWindow.x) * uWindow.y;
  float stretch = 0.40 + x / sqrt(1.0 + 4.5 * x * x);
  Yo = mix(Yo, stretch, strength * 0.72 * (1.0 - lamp));
  Yo = clamp(Yo * max(p_expo, 0.5), 0.0, 1.25);
  Yo = pow(clamp(Yo, 0.0, 1.0), clamp(p_gam, 0.45, 1.6));
  Yo = mix(Yo, max(Yo, Y), lamp);
  // Restore chroma lost to the white veil, but keep saturated lamps on
  // their original hue and never let one channel clip ahead of the others.
  float sat = (max(I.r, max(I.g, I.b)) - min(I.r, min(I.g, I.b))) / max(Y, 0.04);
  vec3 scaled = I * (Yo / max(Y, 0.02));
  vec3 recovered = clamp(Jrgb, 0.0, 1.6);
  float Yj = max(lum(recovered), 0.02);
  vec3 restored = recovered * (Yo / Yj);
  float chromaMix = (0.22 + 0.50 * omega) * (1.0 - p_mono) * (1.0 - 0.82 * sat) * (1.0 - lamp) * (1.0 - 0.55 * sky);
  vec3 K = mix(scaled, restored, chromaMix);
  float peakK = max(K.r, max(K.g, K.b));
  K *= peakK > 1.0 ? 1.0 / peakK : 1.0;
  K = max(K, vec3(0.0));
  // Uniform highlight protection on local lamp peaks: apply one
  // luminance delta to every channel so cores cannot invert, and keep
  // a source floor so recovered shadows do not crush to pure black.
  float floorRGB = min(I.r, min(I.g, I.b));
  float peakRGB = max(I.r, max(I.g, I.b));
  vec3 uniformK = I + vec3(clamp(lum(K) - Y, -floorRGB, 1.0 - peakRGB));
  K = mix(K, uniformK, lamp);
  float crushed = step(max(K.r, max(K.g, K.b)), 0.004) * step(0.02, peakRGB);
  K = mix(K, max(K, I * 0.35), crushed);
  K = mix(K, vec3(lum(K)), p_mono);
  if (p_edge > 0.001) {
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
