import type { DemoId, FrameSource } from "../types";

export const DEMO_SCENES: { id: DemoId; title: string; blurb: string }[] = [
  { id: "highway", title: "Dense Highway Fog", blurb: "Closing brake lights, roadside pedestrian, changing haze" },
  { id: "night", title: "Night Glare Road", blurb: "Oncoming high beams, wet asphalt, pedestrian" },
  { id: "mountain", title: "Mountain Mist", blurb: "Layered ridges and a lead vehicle in drifting fog" },
  { id: "rain", title: "Rain Corridor", blurb: "Brake lights, glare, and a roadside figure" },
];

const W = 1280;
const H = 720;

export class DemoRenderer {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private id: DemoId = "highway";
  private t0 = performance.now();

  constructor() {
    this.canvas = document.createElement("canvas");
    this.canvas.width = W;
    this.canvas.height = H;
    const ctx = this.canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("2D canvas unavailable");
    this.ctx = ctx;
  }

  setScene(id: DemoId): void {
    this.id = id;
    this.t0 = performance.now();
  }

  getScene(): DemoId {
    return this.id;
  }

  speedKmh(now = performance.now()): number {
    const t = (now - this.t0) / 1000;
    const base = this.id === "night" ? 38 : this.id === "rain" ? 34 : this.id === "mountain" ? 44 : 48;
    return Math.round(base + Math.sin(t * 0.35) * 3);
  }

  wetHint(): boolean {
    return this.id === "rain" || this.id === "night";
  }

  tick(now: number): void {
    this.draw(this.ctx, this.id, (now - this.t0) / 1000, W, H);
  }

  drawStill(id: DemoId, dest: HTMLCanvasElement): void {
    const ctx = dest.getContext("2d", { alpha: false });
    if (!ctx) return;
    this.draw(ctx, id, 2.4, dest.width, dest.height);
  }

  asSource(): FrameSource {
    return {
      kind: "demo",
      label: DEMO_SCENES.find((s) => s.id === this.id)?.title ?? "Demo",
      element: this.canvas,
      width: () => this.canvas.width,
      height: () => this.canvas.height,
      tick: (now) => this.tick(now),
      stop: () => undefined,
    };
  }

  private draw(ctx: CanvasRenderingContext2D, id: DemoId, t: number, w: number, h: number): void {
    ctx.setTransform(w / W, 0, 0, h / H, 0, 0);
    if (id === "highway") drawHighway(ctx, t);
    else if (id === "night") drawNight(ctx, t);
    else if (id === "mountain") drawMountain(ctx, t);
    else drawRain(ctx, t);
    grain(ctx, t, id === "night" || id === "rain" ? 0.07 : 0.04);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
}

function drawHighway(ctx: CanvasRenderingContext2D, t: number): void {
  const fogAmt = 0.5 + 0.22 * (0.5 + 0.5 * Math.sin(t * 0.18));
  const fog = rgb(176, 184, 190);
  sky(ctx, rgb(168, 176, 182), rgb(198, 204, 208));
  hills(ctx, t, rgb(120, 128, 132), 0.55);
  road(ctx, t, {
    asphalt: rgb(58, 60, 62),
    fog,
    fogAmt,
    speed: 78,
    wet: 0.08,
    line: rgb(230, 230, 220),
  });
  const leadZ = 0.5 + 0.16 * (0.5 + 0.5 * Math.sin(t * 0.45));
  const cars = [
    { z: leadZ, x: -0.16, kind: "lead" as const },
    { z: 0.64 + 0.03 * Math.sin(t * 0.22 + 1), x: 0.22, kind: "lead" as const },
    { z: 0.8, x: -0.02, kind: "lead" as const },
  ];
  fogBanks(ctx, t, fog, 0.22, 0.34);
  noiseFog(ctx, t, fog, 0.22 + fogAmt * 0.2);
  horizonGlow(ctx, fog, 0.22);
  cars.forEach((c) => vehicle(ctx, c.x, c.z, c.kind, fog, fogAmt * 0.45, t, c.z === leadZ));
  pedestrian(ctx, t);
}

function drawNight(ctx: CanvasRenderingContext2D, t: number): void {
  const fog = rgb(28, 32, 40);
  sky(ctx, rgb(6, 8, 14), rgb(16, 18, 26));
  stars(ctx, t);
  road(ctx, t, {
    asphalt: rgb(14, 15, 18),
    fog,
    fogAmt: 0.28,
    speed: 92,
    wet: 0.72,
    line: rgb(170, 168, 140),
  });
  streetLamps(ctx, t);
  fogBanks(ctx, t, rgb(40, 44, 52), 0.12, 0.22);
  noiseFog(ctx, t, rgb(36, 40, 48), 0.16);
  vehicle(ctx, 0.2, 0.5 + 0.03 * Math.sin(t * 0.4), "lead", fog, 0.12, t, true);
  oncoming(ctx, t, fog);
  pedestrian(ctx, t * 0.7);
  vignette(ctx, 0.55);
}

function drawMountain(ctx: CanvasRenderingContext2D, t: number): void {
  const fog = rgb(186, 194, 200);
  sky(ctx, rgb(150, 168, 184), rgb(206, 214, 218));
  mountainLayers(ctx, t, fog);
  road(ctx, t * 0.7, {
    asphalt: rgb(62, 64, 60),
    fog,
    fogAmt: 0.5,
    speed: 54,
    wet: 0.12,
    line: rgb(220, 214, 180),
    curve: 0.18,
  });
  guardrail(ctx, t);
  fogBanks(ctx, t * 0.8, fog, 0.24, 0.36);
  noiseFog(ctx, t, fog, 0.28);
  vehicle(ctx, 0.08, 0.56, "lead", fog, 0.18, t, true);
}

function drawRain(ctx: CanvasRenderingContext2D, t: number): void {
  const fog = rgb(70, 76, 84);
  sky(ctx, rgb(42, 48, 56), rgb(78, 84, 92));
  road(ctx, t, {
    asphalt: rgb(22, 24, 28),
    fog,
    fogAmt: 0.34,
    speed: 86,
    wet: 0.95,
    line: rgb(200, 198, 170),
  });
  fogBanks(ctx, t, rgb(90, 96, 104), 0.14, 0.24);
  noiseFog(ctx, t, rgb(80, 86, 94), 0.18);
  rainfall(ctx, t);
  vehicle(ctx, -0.16, 0.52 + 0.08 * Math.sin(t * 0.4), "lead", fog, 0.14, t, true);
  oncoming(ctx, t * 1.1, fog);
  pedestrian(ctx, t);
  vignette(ctx, 0.4);
}

function sky(ctx: CanvasRenderingContext2D, top: RGB, bot: RGB): void {
  const g = ctx.createLinearGradient(0, 0, 0, H * 0.55);
  g.addColorStop(0, css(top));
  g.addColorStop(1, css(bot));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

function hills(ctx: CanvasRenderingContext2D, t: number, color: RGB, fade: number): void {
  ctx.fillStyle = css(mixRgb(color, rgb(180, 186, 190), fade));
  ctx.beginPath();
  ctx.moveTo(0, 310);
  for (let x = 0; x <= W; x += 16) {
    const y = 292 + Math.sin(x * 0.01 + t * 0.05) * 10 + Math.sin(x * 0.023) * 6;
    ctx.lineTo(x, y);
  }
  ctx.lineTo(W, 360);
  ctx.lineTo(0, 360);
  ctx.fill();
}

function mountainLayers(ctx: CanvasRenderingContext2D, t: number, fog: RGB): void {
  const layers = [
    { y: 250, amp: 46, col: rgb(92, 108, 118), fade: 0.62 },
    { y: 290, amp: 38, col: rgb(74, 88, 92), fade: 0.42 },
    { y: 330, amp: 28, col: rgb(58, 68, 66), fade: 0.22 },
  ];
  layers.forEach((L, i) => {
    ctx.fillStyle = css(mixRgb(L.col, fog, L.fade));
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 10) {
      const y =
        L.y +
        Math.sin(x * 0.006 + i + t * 0.03) * L.amp +
        Math.sin(x * 0.017 + i * 2) * (L.amp * 0.35);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W, H);
    ctx.fill();
  });
}

function road(
  ctx: CanvasRenderingContext2D,
  t: number,
  opt: {
    asphalt: RGB;
    fog: RGB;
    fogAmt: number;
    speed: number;
    wet: number;
    line: RGB;
    curve?: number;
  },
): void {
  const vpX = W * 0.5 + Math.sin(t * 0.15) * 18 * (opt.curve ?? 0.04);
  const vpY = 292;
  ctx.fillStyle = css(mixRgb(opt.asphalt, opt.fog, opt.fogAmt * 0.35));
  ctx.beginPath();
  ctx.moveTo(vpX - 18, vpY);
  ctx.lineTo(vpX + 18, vpY);
  ctx.lineTo(W + 80, H);
  ctx.lineTo(-80, H);
  ctx.closePath();
  ctx.fill();

  if (opt.wet > 0.2) {
    const g = ctx.createLinearGradient(0, vpY, 0, H);
    g.addColorStop(0, "rgba(180,190,210,0)");
    g.addColorStop(1, `rgba(190,200,220,${0.16 * opt.wet})`);
    ctx.fillStyle = g;
    ctx.fill();
  }

  const dashOff = (t * opt.speed) % 48;
  for (let i = 0; i < 18; i++) {
    const z0 = (i * 48 + dashOff) / 860;
    const z1 = z0 + 0.028;
    if (z1 < 0.04 || z0 > 1) continue;
    laneMark(ctx, vpX, vpY, 0, z0, z1, opt.line, opt.fog, opt.fogAmt, 7);
    laneMark(ctx, vpX, vpY, -1, z0, Math.min(1, z0 + 0.08), opt.line, opt.fog, opt.fogAmt, 5);
    laneMark(ctx, vpX, vpY, 1, z0, Math.min(1, z0 + 0.08), opt.line, opt.fog, opt.fogAmt, 5);
  }

  const fogGrad = ctx.createLinearGradient(0, vpY - 20, 0, H);
  fogGrad.addColorStop(0, cssa(opt.fog, 0.15 + opt.fogAmt * 0.7));
  fogGrad.addColorStop(0.35, cssa(opt.fog, opt.fogAmt * 0.38));
  fogGrad.addColorStop(1, cssa(opt.fog, opt.fogAmt * 0.08));
  ctx.fillStyle = fogGrad;
  ctx.fillRect(0, vpY - 30, W, H - vpY + 30);
}

function laneMark(
  ctx: CanvasRenderingContext2D,
  vpX: number,
  vpY: number,
  lane: number,
  z0: number,
  z1: number,
  line: RGB,
  fog: RGB,
  fogAmt: number,
  width: number,
): void {
  const p0 = project(vpX, vpY, lane * 0.22, z0);
  const p1 = project(vpX, vpY, lane * 0.22, z1);
  const fade = fogAmt * (1 - z0);
  ctx.strokeStyle = css(mixRgb(line, fog, fade));
  ctx.lineWidth = Math.max(1.2, width * z0 * 2.4);
  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);
  ctx.lineTo(p1.x, p1.y);
  ctx.stroke();
}

function vehicle(
  ctx: CanvasRenderingContext2D,
  x: number,
  z: number,
  _kind: "lead",
  fog: RGB,
  fogAmt: number,
  t: number,
  braking = false,
): void {
  const vpX = W * 0.5;
  const vpY = 292;
  const p = project(vpX, vpY, x, z);
  const s = 38 + z * 150;
  const body = mixRgb(rgb(36, 38, 42), fog, fogAmt * (1 - z) * 0.9);
  ctx.fillStyle = css(body);
  roundRect(ctx, p.x - s * 0.48, p.y - s * 0.42, s * 0.96, s * 0.5, 6 * z);
  ctx.fill();
  ctx.fillStyle = css(mixRgb(rgb(20, 22, 26), fog, fogAmt * (1 - z)));
  roundRect(ctx, p.x - s * 0.34, p.y - s * 0.62, s * 0.68, s * 0.28, 5 * z);
  ctx.fill();
  const glow = braking ? 0.85 + 0.15 * Math.sin(t * 8) : 0.55 + 0.1 * Math.sin(t * 6);
  tailLight(ctx, p.x - s * 0.32, p.y - s * 0.12, 8 + z * 12, glow, fogAmt * (1 - z) * 0.35);
  tailLight(ctx, p.x + s * 0.32, p.y - s * 0.12, 8 + z * 12, glow, fogAmt * (1 - z) * 0.35);
}

function pedestrian(ctx: CanvasRenderingContext2D, t: number): void {
  const z = 0.62 + 0.04 * Math.sin(t * 0.5);
  const p = project(W * 0.5, 292, -0.3, z);
  const h = 42 + z * 96;
  const w = h * 0.34;
  ctx.fillStyle = "rgba(28, 30, 34, 0.92)";
  ctx.fillRect(p.x - w * 0.35, p.y - h * 0.72, w * 0.7, h * 0.72);
  ctx.beginPath();
  ctx.arc(p.x, p.y - h * 0.82, w * 0.28, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(220, 235, 70, 1)";
  ctx.fillRect(p.x - w * 0.46, p.y - h * 0.66, w * 0.92, h * 0.34);
}

function tailLight(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, glow: number, fade: number): void {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r * 4.2);
  g.addColorStop(0, `rgba(255,70,50,${0.95 * glow * (1 - fade * 0.4)})`);
  g.addColorStop(0.35, `rgba(255,40,30,${0.35 * glow})`);
  g.addColorStop(1, "rgba(255,40,30,0)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r * 4.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = `rgba(255,40,30,${0.95 * (1 - fade * 0.3)})`;
  ctx.beginPath();
  ctx.arc(x, y, r * 0.45, 0, Math.PI * 2);
  ctx.fill();
}

function oncoming(ctx: CanvasRenderingContext2D, t: number, fog: RGB): void {
  const cycle = (t * 0.18) % 1;
  const z = 0.18 + cycle * 0.7;
  const p = project(W * 0.5, 292, 0.28, z);
  const s = 20 + z * 90;
  headlight(ctx, p.x - s * 0.22, p.y - s * 0.1, 10 + z * 22, fog);
  headlight(ctx, p.x + s * 0.22, p.y - s * 0.1, 10 + z * 22, fog);
}

function headlight(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, _fog: RGB): void {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r * 5);
  g.addColorStop(0, "rgba(255,250,230,0.95)");
  g.addColorStop(0.2, "rgba(255,236,180,0.45)");
  g.addColorStop(1, "rgba(255,220,140,0)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r * 5, 0, Math.PI * 2);
  ctx.fill();
}

function streetLamps(ctx: CanvasRenderingContext2D, t: number): void {
  for (let i = 0; i < 5; i++) {
    const z = ((i * 0.18 + (t * 0.08) % 0.18) % 0.9) + 0.08;
    const p = project(W * 0.5, 292, -0.72, z);
    ctx.strokeStyle = "rgba(40,42,48,0.8)";
    ctx.lineWidth = 2 + z * 3;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x, p.y - 40 - z * 80);
    ctx.stroke();
    const g = ctx.createRadialGradient(p.x, p.y - 40 - z * 80, 0, p.x, p.y - 40 - z * 80, 30 + z * 50);
    g.addColorStop(0, "rgba(255,214,140,0.55)");
    g.addColorStop(1, "rgba(255,214,140,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.x, p.y - 40 - z * 80, 30 + z * 50, 0, Math.PI * 2);
    ctx.fill();
  }
}

function guardrail(ctx: CanvasRenderingContext2D, t: number): void {
  ctx.strokeStyle = "rgba(170,176,170,0.45)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  for (let z = 0.08; z < 1; z += 0.04) {
    const p = project(W * 0.5 + Math.sin(t * 0.1) * 10, 292, -0.62, z);
    if (z === 0.08) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
  ctx.stroke();
}

function fogBanks(ctx: CanvasRenderingContext2D, t: number, fog: RGB, a: number, b: number): void {
  for (let i = 0; i < 7; i++) {
    const x = ((i * 210 + t * (18 + i * 4)) % (W + 240)) - 120;
    const y = 250 + (i % 3) * 70 + Math.sin(t * 0.4 + i) * 12;
    const rx = 180 + (i % 4) * 40;
    const ry = 50 + (i % 3) * 16;
    const g = ctx.createRadialGradient(x, y, 10, x, y, rx);
    const alpha = a + (b - a) * ((i % 3) / 3);
    g.addColorStop(0, cssa(fog, alpha * 0.55));
    g.addColorStop(1, cssa(fog, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

function noiseFog(ctx: CanvasRenderingContext2D, t: number, fog: RGB, amount: number): void {
  const g = ctx.createLinearGradient(0, 220, 0, H);
  g.addColorStop(0, cssa(fog, amount * 0.85));
  g.addColorStop(0.45, cssa(fog, amount * 0.4));
  g.addColorStop(1, cssa(fog, amount * 0.08));
  ctx.fillStyle = g;
  ctx.fillRect(0, 220, W, H - 220);
  ctx.globalAlpha = amount * 0.35;
  for (let i = 0; i < 18; i++) {
    const x = (hash(i * 2.1) * W + t * (8 + i)) % W;
    const y = 240 + hash(i * 5.7) * 280;
    const rx = 90 + hash(i * 3.3) * 160;
    const ry = 28 + hash(i * 8.8) * 36;
    const rg = ctx.createRadialGradient(x, y, 4, x, y, rx);
    rg.addColorStop(0, cssa(fog, 0.55));
    rg.addColorStop(1, cssa(fog, 0));
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function horizonGlow(ctx: CanvasRenderingContext2D, fog: RGB, a: number): void {
  const g = ctx.createLinearGradient(0, 240, 0, 360);
  g.addColorStop(0, cssa(fog, 0));
  g.addColorStop(0.5, cssa(fog, a));
  g.addColorStop(1, cssa(fog, 0));
  ctx.fillStyle = g;
  ctx.fillRect(0, 240, W, 140);
}

function rainfall(ctx: CanvasRenderingContext2D, t: number): void {
  ctx.strokeStyle = "rgba(210,220,230,0.28)";
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 90; i++) {
    const x = (hash(i * 13.1) * W + t * 40) % W;
    const y = (hash(i * 7.7) * H + t * 520) % H;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - 6, y + 18);
    ctx.stroke();
  }
}

function stars(ctx: CanvasRenderingContext2D, t: number): void {
  for (let i = 0; i < 40; i++) {
    const x = hash(i * 3.3) * W;
    const y = hash(i * 9.1) * 240;
    const a = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(t + i));
    ctx.fillStyle = `rgba(220,230,255,${a})`;
    ctx.fillRect(x, y, 1.4, 1.4);
  }
}

function vignette(ctx: CanvasRenderingContext2D, amount: number): void {
  const g = ctx.createRadialGradient(W / 2, H / 2, H * 0.2, W / 2, H / 2, H * 0.78);
  g.addColorStop(0, "rgba(0,0,0,0)");
  g.addColorStop(1, `rgba(0,0,0,${amount})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

function grain(ctx: CanvasRenderingContext2D, t: number, amount: number): void {
  ctx.globalAlpha = amount;
  for (let i = 0; i < 220; i++) {
    const x = hash(i * 1.7 + t * 10) * W;
    const y = hash(i * 4.9 + t * 7) * H;
    ctx.fillStyle = i % 2 ? "#fff" : "#000";
    ctx.fillRect(x, y, 1.2, 1.2);
  }
  ctx.globalAlpha = 1;
}

function project(vpX: number, vpY: number, x: number, z: number): { x: number; y: number } {
  const zz = Math.max(0.05, z);
  return {
    x: vpX + x * zz * W * 0.55,
    y: vpY + zz * (H - vpY),
  };
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

type RGB = [number, number, number];
function rgb(r: number, g: number, b: number): RGB {
  return [r, g, b];
}
function css(c: RGB): string {
  return `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
}
function cssa(c: RGB, a: number): string {
  return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
}
function mixRgb(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
function hash(n: number): number {
  const x = Math.sin(n * 127.1) * 43758.5453;
  return x - Math.floor(x);
}
