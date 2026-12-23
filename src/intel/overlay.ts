import { displayHazard } from "../i18n";
import type { Track } from "./types";

export function drawOverlay(
  canvas: HTMLCanvasElement,
  video: HTMLCanvasElement,
  tracks: Track[],
  opts: { hazards: boolean; lanes: boolean; hud: boolean; demo?: boolean },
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
  if (opts.lanes) drawLanes(ctx, box, opts.hud);
  if (!opts.hazards) return;
  for (const tr of tracks) drawBracket(ctx, box, tr, opts.hud, rect.width, rect.height, !!opts.demo);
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

function drawLanes(
  ctx: CanvasRenderingContext2D,
  box: { x: number; y: number; w: number; h: number },
  hud: boolean,
): void {
  const vpX = box.x + box.w * 0.5;
  const vpY = box.y + box.h * 0.4;
  const y1 = box.y + box.h * 0.96;
  ctx.save();
  ctx.strokeStyle = hud ? "rgba(56, 189, 248, 0.92)" : "rgba(56, 189, 248, 0.55)";
  ctx.lineWidth = hud ? 3 : 2;
  ctx.setLineDash(hud ? [] : [8, 10]);
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(vpX + side * box.w * 0.03, vpY);
    ctx.quadraticCurveTo(vpX + side * box.w * 0.16, box.y + box.h * 0.68, vpX + side * box.w * 0.34, y1);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.restore();
}

function drawBracket(
  ctx: CanvasRenderingContext2D,
  box: { x: number; y: number; w: number; h: number },
  tr: Track,
  hud: boolean,
  stageW: number,
  stageH: number,
  demo = false,
): void {
  const x = box.x + tr.x * box.w;
  const y = box.y + tr.y * box.h;
  const w = Math.max(18, tr.w * box.w);
  const h = Math.max(16, tr.h * box.h);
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
  const viewH = stageH || box.h;
  let fontPx = hud ? 13 : 11;
  const weight = hud ? 800 : 700;
  ctx.font = `${weight} ${fontPx}px ui-sans-serif, system-ui, sans-serif`;
  let tw = ctx.measureText(label).width;
  const maxLabel = Math.max(48, viewW - 18);
  while (tw > maxLabel && fontPx > 9) {
    fontPx -= 1;
    ctx.font = `${weight} ${fontPx}px ui-sans-serif, system-ui, sans-serif`;
    tw = ctx.measureText(label).width;
  }
  let lx = x;
  if (lx + tw + 10 > viewW - 4) lx = viewW - 4 - tw - 10;
  if (lx < 4) lx = 4;
  const labelTop = Math.max(4, Math.min(Math.max(box.y, y - 16), viewH - 20));
  ctx.fillRect(lx, labelTop, tw + 10, 15);
  ctx.fillStyle = color;
  ctx.fillText(label, lx + 5, labelTop + 11);
  ctx.restore();
}

function corner(ctx: CanvasRenderingContext2D, x: number, y: number, dx: number, dy: number): void {
  ctx.beginPath();
  ctx.moveTo(x + dx, y);
  ctx.lineTo(x, y);
  ctx.lineTo(x, y + dy);
  ctx.stroke();
}
