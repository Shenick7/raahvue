import { cardSizePx, type CardChip, type CardSize, type JourneyCardModel } from "./journeyCardModel";

const CYAN = "#38bdf8";
const AMBER = "#f59e0b";
const TEXT = "#eef6fb";
const MUTED = "#8aa0b2";
const PANEL = "#071018";

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth) current = next;
    else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function chipHeight(ctx: CanvasRenderingContext2D, chip: CardChip, w: number, story: boolean): number {
  ctx.font = story ? "600 26px system-ui, sans-serif" : "600 22px system-ui, sans-serif";
  const valueLines = wrapText(ctx, chip.value, w - 36);
  return (story ? 36 : 30) + valueLines.length * (story ? 32 : 28) + 20;
}

function drawChip(
  ctx: CanvasRenderingContext2D,
  chip: CardChip,
  x: number,
  y: number,
  w: number,
  story: boolean,
): number {
  const h = chipHeight(ctx, chip, w, story);
  ctx.fillStyle = "rgba(56, 189, 248, 0.12)";
  ctx.strokeStyle = "rgba(56, 189, 248, 0.45)";
  ctx.lineWidth = 2;
  roundRect(ctx, x, y, w, h, 18);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = CYAN;
  ctx.font = story ? "700 20px system-ui, sans-serif" : "700 18px system-ui, sans-serif";
  ctx.fillText(chip.label.toUpperCase(), x + 18, y + (story ? 32 : 28));
  ctx.fillStyle = TEXT;
  ctx.font = story ? "600 26px system-ui, sans-serif" : "600 22px system-ui, sans-serif";
  wrapText(ctx, chip.value, w - 36).forEach((line, i) => {
    ctx.fillText(line, x + 18, y + (story ? 68 : 58) + i * (story ? 32 : 28));
  });
  return h;
}

function drawRouteLine(
  ctx: CanvasRenderingContext2D,
  model: JourneyCardModel,
  x: number,
  y: number,
  w: number,
  story: boolean,
): number {
  const stops = model.stops;
  const lineY = y + 18;
  ctx.strokeStyle = CYAN;
  ctx.lineWidth = 8;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x + 18, lineY);
  ctx.lineTo(x + w - 18, lineY);
  ctx.stroke();

  const nameSize = story ? 28 : 22;
  const detailSize = story ? 22 : 18;
  stops.forEach((stop, i) => {
    const t = stops.length === 1 ? 0.5 : i / (stops.length - 1);
    const cx = x + 18 + t * (w - 36);
    const end = i === 0 || i === stops.length - 1;
    ctx.fillStyle = end ? AMBER : CYAN;
    ctx.beginPath();
    ctx.arc(cx, lineY, end ? 14 : 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.textAlign = i === 0 ? "left" : i === stops.length - 1 ? "right" : "center";
    const labelX = i === 0 ? x : i === stops.length - 1 ? x + w : cx;
    ctx.fillStyle = TEXT;
    ctx.font = `700 ${nameSize}px system-ui, sans-serif`;
    ctx.fillText(stop.name, labelX, lineY + (story ? 52 : 44));
    if (stop.detail) {
      ctx.fillStyle = MUTED;
      ctx.font = `500 ${detailSize}px system-ui, sans-serif`;
      ctx.fillText(stop.detail, labelX, lineY + (story ? 82 : 68));
    }
  });
  ctx.textAlign = "left";
  return story ? 118 : 96;
}

function drawSide(
  ctx: CanvasRenderingContext2D,
  title: string,
  chips: CardChip[],
  x: number,
  top: number,
  colW: number,
  story: boolean,
): number {
  ctx.fillStyle = AMBER;
  ctx.font = story ? "700 26px system-ui, sans-serif" : "700 22px system-ui, sans-serif";
  ctx.fillText(title, x, top);
  let cy = top + (story ? 18 : 14);
  if (!chips.length) {
    ctx.fillStyle = MUTED;
    ctx.font = story ? "500 22px system-ui, sans-serif" : "500 20px system-ui, sans-serif";
    ctx.fillText("No matching live chip", x, cy + 32);
    return cy + 48 - top;
  }
  chips.forEach((chip) => {
    cy += story ? 16 : 12;
    cy += drawChip(ctx, chip, x, cy, colW, story);
  });
  return cy - top;
}

export function drawJourneyCard(
  canvas: HTMLCanvasElement,
  model: JourneyCardModel,
  size: CardSize,
): void {
  const { width, height } = cardSizePx(size);
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas unavailable");
  const story = size === "story";
  const pad = story ? 64 : 48;

  const bg = ctx.createLinearGradient(0, 0, 0, height);
  bg.addColorStop(0, "#041018");
  bg.addColorStop(0.45, "#071820");
  bg.addColorStop(1, "#02060a");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = "rgba(56, 189, 248, 0.08)";
  ctx.beginPath();
  ctx.ellipse(width * 0.2, height * 0.12, 280, 180, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(245, 158, 11, 0.07)";
  ctx.beginPath();
  ctx.ellipse(width * 0.85, height * 0.2, 240, 160, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = CYAN;
  ctx.font = "700 28px system-ui, sans-serif";
  ctx.fillText("RAAHVUE", pad, pad + 8);
  ctx.fillStyle = MUTED;
  ctx.font = "600 20px system-ui, sans-serif";
  ctx.fillText("A Shenick Jain Product", pad, pad + 38);

  ctx.fillStyle = TEXT;
  ctx.font = story ? "800 68px system-ui, sans-serif" : "800 48px system-ui, sans-serif";
  const titleLines = wrapText(ctx, model.title, width - pad * 2);
  let y = pad + (story ? 128 : 96);
  titleLines.slice(0, 2).forEach((line) => {
    ctx.fillText(line, pad, y);
    y += story ? 78 : 56;
  });

  ctx.fillStyle = MUTED;
  ctx.font = "600 24px system-ui, sans-serif";
  ctx.fillText("Road journey card", pad, y);
  y += story ? 40 : 28;

  const stats = [
    model.distanceText,
    model.durationText,
    model.departText && `Dep ${model.departText}`,
    model.arriveText && `Arr ${model.arriveText}`,
  ].filter((v): v is string => !!v);
  if (stats.length) {
    ctx.fillStyle = PANEL;
    roundRect(ctx, pad, y, width - pad * 2, story ? 92 : 72, 20);
    ctx.fill();
    ctx.fillStyle = TEXT;
    ctx.font = story ? "700 30px system-ui, sans-serif" : "700 24px system-ui, sans-serif";
    ctx.fillText(stats.join("   ·   "), pad + 24, y + (story ? 58 : 46));
    y += story ? 128 : 96;
  }

  y += drawRouteLine(ctx, model, pad, y, width - pad * 2, story);
  y += story ? 28 : 16;

  const colW = (width - pad * 2 - 24) / 2;
  const leftH = drawSide(ctx, model.origin, model.originChips, pad, y, colW, story);
  const rightH = drawSide(ctx, model.destination, model.destChips, pad + colW + 24, y, colW, story);
  y += Math.max(leftH, rightH) + (story ? 40 : 20);

  if (model.notes.length && story) {
    ctx.fillStyle = AMBER;
    ctx.font = "500 22px system-ui, sans-serif";
    model.notes.slice(0, 3).forEach((note) => {
      wrapText(ctx, note, width - pad * 2).slice(0, 2).forEach((line) => {
        ctx.fillText(line, pad, y);
        y += 28;
      });
    });
  }

  const attr = model.attribution;
  ctx.font = "500 18px system-ui, sans-serif";
  const attrLines = attr.flatMap((line) => wrapText(ctx, line, width - pad * 2));
  const footerBlock = 56 + attrLines.length * 24;
  let ay = height - pad - footerBlock + 8;
  ctx.fillStyle = MUTED;
  attrLines.forEach((line) => {
    ctx.fillText(line, pad, ay);
    ay += 24;
  });
  ctx.fillStyle = TEXT;
  ctx.font = "700 24px system-ui, sans-serif";
  ctx.fillText(model.shareUrl, pad, height - pad);
  ctx.fillStyle = MUTED;
  ctx.font = "500 18px system-ui, sans-serif";
  ctx.textAlign = "right";
  ctx.fillText(`Card drawn ${model.generatedAtIST}`, width - pad, height - pad);
  ctx.textAlign = "left";
}

export async function canvasPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Could not render the journey card image.");
  return blob;
}
