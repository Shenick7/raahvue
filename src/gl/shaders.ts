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
uniform vec3 uAir;
uniform float uA;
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
    I = mix(raw, n / 8.0, clamp(p_dn * 0.85, 0.0, 0.82));
  }

  vec4 m = texture2D(uMean, v);
  float dark = m.r;
  float mean = m.g;
  float dev = texture2D(uDev, v).r / 4.0;
  float A = max(uA, 0.12);
  float t = clamp(1.0 - p_omega * dark / A, 0.16, 1.0);

  vec3 J = (I - uAir) / t + uAir;
  J = clamp(mix(I, J, 0.9), 0.0, 1.25);
  float Y = lum(I);
  float Jy = mix(Y, (Y - A) / t + A, 0.9);
  float mJ = mix(mean, (mean - A) / t + A, 0.9);
  float dJ = dev / t;
  float lit = smoothstep(0.02, 0.12, mean);
  float detail = smoothstep(0.012, 0.07, dJ);
  float g = mix(1.0, p_cgain, detail * lit);
  float mOut = mix(mJ, 0.44, p_flat * lit * 0.55);
  float Yo = mOut + (Jy - mJ) * g;

  float sh = p_shadow * (1.0 - smoothstep(0.0, 0.46, Yo));
  Yo = Yo + sh * (0.40 - Yo) * 0.92;

  float hi = smoothstep(0.52, 0.96, Yo);
  Yo = mix(Yo, 0.54 + (Yo - 0.54) / (1.0 + p_glare * 3.4), hi * p_glare);
  float wet = smoothstep(0.18, 0.62, Yo) * (1.0 - hi);
  Yo = mix(Yo, Yo * (1.0 + 0.18 * p_glare), wet * step(0.7, p_glare));

  if (p_sharp > 0.001) {
    float hp = Y - 0.25 * (L(vec2(1.0, 0.0)) + L(vec2(-1.0, 0.0)) + L(vec2(0.0, 1.0)) + L(vec2(0.0, -1.0)));
    Yo += p_sharp * hp * 1.85;
  }

  Yo = clamp(Yo, 0.0, 1.4);
  float Yj = max(lum(J), 0.02);
  vec3 chroma = clamp(J / Yj, 0.0, 2.2);
  vec3 K = Yo * mix(vec3(1.0), chroma, 0.62 * (1.0 - p_mono));
  K = pow(clamp(K * p_expo, 0.0, 1.0), vec3(p_gam));

  if (p_glare > 0.001) {
    float peak = max(K.r, max(K.g, K.b));
    float crush = smoothstep(0.62, 0.98, peak) * p_glare;
    K = mix(K, K / (1.0 + crush * 2.3), crush);
  }

  // Blend a bounded, histogram-based stretch into low-contrast frames.
  // Use the same incoming pixels as the raw view, without inserting detail.
  float strength = smoothstep(1.0, 2.6, uWindow.y) * p_omega;
  vec3 stretch = (raw - uWindow.x) * uWindow.y + vec3(0.48);
  K = mix(K, clamp(stretch, 0.0, 1.0), strength * 0.84);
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

  float dither = fract(sin(dot(v, vec2(12.9898, 78.233))) * 43758.5453);
  K += (dither - 0.5) * 0.012;

  gl_FragColor = vec4(clamp(K, 0.0, 1.0), 1.0);
}
`;

export function fragmentSource(body: string, version: 1 | 2): string {
  return fs(body, version);
}
