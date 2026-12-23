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
  float k = mix(uK, 1.0, smoothstep(0.045, 0.20, d));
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
  for (int j = 0; j < 4; j++) {
    for (int i = 0; i < 4; i++) {
      vec2 uv = v + (vec2(float(i), float(j)) - 1.5) * 2.0 * uTs;
      s += abs(lum(texture2D(uSrc, uv).rgb) - texture2D(uMean, uv).g);
    }
  }
  gl_FragColor = vec4(clamp(s / 16.0 * 4.0, 0.0, 1.0), 0.0, 0.0, 1.0);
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
uniform float p_omega;
uniform float p_cgain;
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
    I = mix(raw, n / 8.0, clamp(p_dn * 0.46, 0.0, 0.82));
  }

  // Keep luminance ordered through headlight glare. A peak-dependent
  // divisor used to invert bright lane paint and streetlamp cores.
  vec4 m = texture2D(uMean, v);
  float Y = lum(I);
  float mean = m.g;
  float dev = texture2D(uDev, v).r * 0.25;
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
  Yo -= p_glare * 0.105 * Yo * Yo * Yo;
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
  // Stretch narrow histograms without pushing the tails to white or black.
  float strength = smoothstep(1.0, 2.6, uWindow.y) * p_omega;
  float x = (Y - uWindow.x) * uWindow.y;
  float stretch = 0.48 + x / sqrt(1.0 + 4.5 * x * x);
  Yo = mix(Yo, stretch, strength * 0.84);
  // Add the same delta to all channels. Preserve signal colours and
  // prevent one channel clipping before the others.
  float floorRGB = min(I.r, min(I.g, I.b));
  float peakRGB = max(I.r, max(I.g, I.b));
  vec3 K = I + vec3(clamp(Yo - Y, -floorRGB, 1.0 - peakRGB));
  K = mix(K, vec3(lum(K)), p_mono);
  if (p_edge > 0.001) {
    float s = 1.5;
    float tl = L(vec2(-s, s)), tc = L(vec2(0.0, s)), tr = L(vec2(s, s));
    float ml = L(vec2(-s, 0.0)), mr = L(vec2(s, 0.0));
    float bl = L(vec2(-s,-s)), bc = L(vec2(0.0,-s)), br = L(vec2(s,-s));
    float gx = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl);
    float gy = (tl + 2.0 * tc + tr) - (bl + 2.0 * bc + br);
    float mag = length(vec2(gx, gy)) * g;
    float e = smoothstep(0.14, 0.42, mag) * lit;
    K = mix(K, vec3(1.0, 0.82, 0.15), e * p_edge);
  }

  if (p_warm > 0.001) {
    float Lw = lum(K);
    vec3 amber = vec3(1.0, 0.70, 0.22) * (0.35 + 0.85 * Lw);
    K = mix(K, amber, p_warm);
  }

  gl_FragColor = vec4(clamp(K, 0.0, 1.0), 1.0);
}
`;

export function fragmentSource(body: string, version: 1 | 2): string {
  return fs(body, version);
}
