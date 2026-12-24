import { displayHazard } from "../i18n";
import type { Track } from "./types";

const MAX_BOXES = 3;

export function drawOverlay(
  canvas: HTMLCanvasElement,
  video: HTMLCanvasElement,
  tracks: Track[],
  opts: { hazards: boolean; hud: boolean; demo?: boolean },
): void {
  const stage = video.parentElement ?? video;
  const rect = stage.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(1, Math.round(rect.width * dpr));
  const h = Math.max(1, Math.round(rect.height * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvas.style.left = "0";
  canvas.style.top = "0";
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, rect.width, rect.height);

  const box = contentBox(video, rect);
  if (!opts.hazards) return;
  const clip = overlayClip(rect);
  ctx.save();
  ctx.beginPath();
  ctx.rect(clip.x, clip.y, clip.w, clip.h);
  ctx.clip();
  const ranked = [...tracks]
    .sort((a, b) => (b.score || b.h) - (a.score || a.h))
    .slice(0, MAX_BOXES);
  const placed: { x: number; y: number; w: number; h: number }[] = [];
  for (const tr of ranked) {
    drawBracket(ctx, box, tr, opts.hud, rect.width, rect.height, !!opts.demo, clip, placed);
  }
  ctx.restore();
}

function overlayClip(rect: DOMRect): { x: number; y: number; w: number; h: number } {
  let top = 8;
  let bottom = rect.height - 8;
  const blockers = [
    document.getElementById("telemetry"),
    document.getElementById("hudStack"),
    document.getElementById("btnViews"),
    document.getElementById("cockpitControls"),
    document.getElementById("camTools"),
    document.getElementById("strengthBar"),
    document.getElementById("dock"),
  ];
  for (const el of blockers) {
    if (!el || el.classList.contains("hidden")) continue;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const localTop = r.top - rect.top;
    const localBottom = r.bottom - rect.top;
    const mid = (localTop + localBottom) / 2;
    if (mid < rect.height * 0.45) top = Math.max(top, localBottom + 6);
    else bottom = Math.min(bottom, localTop - 6);
  }
  const y = Math.max(0, top);
  const h = Math.max(24, Math.min(rect.height, bottom) - y);
  return { x: 4, y, w: Math.max(24, rect.width - 8), h };
}

function contentBox(video: HTMLCanvasElement, rect: DOMRect): { x: number; y: number; w: number; h: number } {
  const vw = video.width || 1;
  const vh = video.height || 1;
  const scale = Math.max(rect.width / vw, rect.height / vh);
  const w = vw * scale;
  const h = vh * scale;
  return {
    x: (rect.width - w) / 2,
    y: (rect.height - h) / 2,
    w,
    h,
  };
}

function drawBracket(
  ctx: CanvasRenderingContext2D,
  box: { x: number; y: number; w: number; h: number },
  tr: Track,
  hud: boolean,
  stageW: number,
  _stageH: number,
  demo: boolean,
  clip: { x: number; y: number; w: number; h: number },
  placed: { x: number; y: number; w: number; h: number }[],
): void {
  const x = box.x + tr.x * box.w;
  const y = box.y + tr.y * box.h;
  const w = Math.max(18, tr.w * box.w);
  const h = Math.max(16, tr.h * box.h);
  if (x + w < clip.x || y + h < clip.y || x > clip.x + clip.w || y > clip.y + clip.h) return;
  const color = tr.proximity === "close" ? "#EF4444" : tr.proximity === "mid" ? "#F59E0B" : "#34D399";
  const arm = Math.min(18, w * 0.28, h * 0.28);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = hud ? 12 : 8;
  ctx.lineWidth = hud ? 3 : 2;
  corner(ctx, x, y, arm, arm);
  corner(ctx, x + w, y, -arm, arm);
  corner(ctx, x, y + h, arm, -arm);
  corner(ctx, x + w, y + h, -arm, -arm);
  ctx.shadowBlur = 0;
  ctx.fillStyle = hud ? "rgba(0,0,0,0.78)" : "rgba(0,0,0,0.55)";
  // CV heuristics have no calibrated confidence: never render a % for them
  // (strip one defensively if a label ever carries it). No % is shown at all.
  const base = displayHazard(tr.alert || tr.label).replace(/\s*\d+(\.\d+)?%$/, "");
  const label = demo ? "SIM · " + base : base;
  const viewW = stageW || box.w;
  let fontPx = hud ? 13 : 11;
  const weight = hud ? 800 : 700;
  ctx.font = `${weight} ${fontPx}px ui-sans-serif, system-ui, sans-serif`;
  let tw = ctx.measureText(label).width;
  const maxLabel = Math.max(48, Math.min(viewW, clip.w) - 18);
  while (tw > maxLabel && fontPx > 9) {
    fontPx -= 1;
    ctx.font = `${weight} ${fontPx}px ui-sans-serif, system-ui, sans-serif`;
    tw = ctx.measureText(label).width;
  }
  let lx = x;
  if (lx + tw + 10 > clip.x + clip.w - 4) lx = clip.x + clip.w - 4 - tw - 10;
  if (lx < clip.x + 4) lx = clip.x + 4;
  let labelTop = Math.max(clip.y + 2, Math.min(Math.max(box.y, y - 16), clip.y + clip.h - 18));
  const labelBox = { x: lx, y: labelTop, w: tw + 10, h: 15 };
  for (let n = 0; n < 6 && placed.some((p) => overlaps(p, labelBox)); n++) {
    labelTop = Math.min(clip.y + clip.h - 18, labelTop + 16);
    labelBox.y = labelTop;
  }
  if (placed.some((p) => overlaps(p, labelBox))) {
    ctx.restore();
    return;
  }
  placed.push(labelBox);
  ctx.fillRect(lx, labelTop, tw + 10, 15);
  ctx.fillStyle = color;
  ctx.fillText(label, lx + 5, labelTop + 11);
  ctx.restore();
}

function overlaps(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function corner(ctx: CanvasRenderingContext2D, x: number, y: number, dx: number, dy: number): void {
  ctx.beginPath();
  ctx.moveTo(x + dx, y);
  ctx.lineTo(x, y);
  ctx.lineTo(x, y + dy);
  ctx.stroke();
}
