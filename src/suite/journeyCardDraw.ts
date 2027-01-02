import {
  cardSizePx,
  projectRoutePath,
  type CardChip,
  type CardSize,
  type JourneyCardModel,
} from "./journeyCardModel";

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

function drawChip(
  ctx: CanvasRenderingContext2D,
  chip: CardChip,
  x: number,
  y: number,
  w: number,
  h: number,
  story: boolean,
): void {
  ctx.fillStyle = "rgba(56, 189, 248, 0.14)";
  ctx.strokeStyle = "rgba(56, 189, 248, 0.5)";
  ctx.lineWidth = 2;
  roundRect(ctx, x, y, w, h, 20);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = CYAN;
  ctx.font = story ? "700 22px system-ui, sans-serif" : "700 16px system-ui, sans-serif";
  ctx.fillText(chip.label.toUpperCase(), x + 20, y + (story ? 34 : 26));
  ctx.fillStyle = TEXT;
  ctx.font = story ? "700 28px system-ui, sans-serif" : "700 20px system-ui, sans-serif";
  wrapText(ctx, chip.value, w - 40).slice(0, 2).forEach((line, i) => {
    ctx.fillText(line, x + 20, y + (story ? 72 : 52) + i * (story ? 32 : 24));
  });
}

function drawMiniMap(
  ctx: CanvasRenderingContext2D,
  model: JourneyCardModel,
  x: number,
  y: number,
  w: number,
  h: number,
  story: boolean,
): void {
  ctx.fillStyle = "#06141c";
  ctx.strokeStyle = "rgba(56, 189, 248, 0.35)";
  ctx.lineWidth = 2;
  roundRect(ctx, x, y, w, h, 24);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = MUTED;
  ctx.font = story ? "600 20px system-ui, sans-serif" : "600 16px system-ui, sans-serif";
  ctx.fillText(model.routePath.length ? "Route shape from OSRM road geometry" : "Route shape unavailable", x + 22, y + (story ? 34 : 26));

  if (model.routePath.length < 2) {
    ctx.fillStyle = MUTED;
    ctx.font = story ? "500 24px system-ui, sans-serif" : "500 18px system-ui, sans-serif";
    ctx.fillText("Road geometry was not available for this card.", x + 22, y + h / 2);
    return;
  }

  const pts = projectRoutePath(model.routePath, { x, y: y + 28, w, h: h - 36 }, story ? 36 : 28);
  if (pts.length < 2) return;
  ctx.strokeStyle = "rgba(56, 189, 248, 0.28)";
  ctx.lineWidth = story ? 16 : 12;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.stroke();
  ctx.strokeStyle = CYAN;
  ctx.lineWidth = story ? 7 : 5;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.stroke();

  const ends = [
    { p: pts[0], label: model.origin },
    { p: pts[pts.length - 1], label: model.destination },
  ];
  ends.forEach(({ p, label }) => {
    ctx.fillStyle = AMBER;
    ctx.beginPath();
    ctx.arc(p.x, p.y, story ? 12 : 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = TEXT;
    ctx.font = story ? "700 22px system-ui, sans-serif" : "700 16px system-ui, sans-serif";
    const tw = ctx.measureText(label).width;
    const lx = Math.min(Math.max(p.x + 16, x + 12), x + w - tw - 12);
    const ly = Math.min(Math.max(p.y - 14, y + 52), y + h - 16);
    ctx.fillText(label, lx, ly);
  });
}

function drawStops(
  ctx: CanvasRenderingContext2D,
  model: JourneyCardModel,
  x: number,
  y: number,
  w: number,
  story: boolean,
): number {
  const stops = model.stops;
  const lineY = y + 16;
  ctx.strokeStyle = CYAN;
  ctx.lineWidth = story ? 8 : 6;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x + 16, lineY);
  ctx.lineTo(x + w - 16, lineY);
  ctx.stroke();
  stops.forEach((stop, i) => {
    const t = stops.length === 1 ? 0.5 : i / (stops.length - 1);
    const cx = x + 16 + t * (w - 32);
    const end = i === 0 || i === stops.length - 1;
    ctx.fillStyle = end ? AMBER : CYAN;
    ctx.beginPath();
    ctx.arc(cx, lineY, end ? (story ? 13 : 10) : story ? 9 : 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.textAlign = i === 0 ? "left" : i === stops.length - 1 ? "right" : "center";
    const labelX = i === 0 ? x : i === stops.length - 1 ? x + w : cx;
    ctx.fillStyle = TEXT;
    ctx.font = story ? "700 26px system-ui, sans-serif" : "700 18px system-ui, sans-serif";
    ctx.fillText(stop.name, labelX, lineY + (story ? 46 : 36));
    if (stop.detail) {
      ctx.fillStyle = MUTED;
      ctx.font = story ? "500 20px system-ui, sans-serif" : "500 15px system-ui, sans-serif";
      ctx.fillText(stop.detail, labelX, lineY + (story ? 72 : 56));
    }
  });
  ctx.textAlign = "left";
  return story ? 108 : 84;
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
  const pad = story ? 56 : 40;

  const bg = ctx.createLinearGradient(0, 0, 0, height);
  bg.addColorStop(0, "#041018");
  bg.addColorStop(0.45, "#071820");
  bg.addColorStop(1, "#02060a");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = "rgba(56, 189, 248, 0.08)";
  ctx.beginPath();
  ctx.ellipse(width * 0.18, height * 0.1, 300, 190, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(245, 158, 11, 0.07)";
  ctx.beginPath();
  ctx.ellipse(width * 0.86, height * 0.16, 250, 170, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = CYAN;
  ctx.font = story ? "700 30px system-ui, sans-serif" : "700 24px system-ui, sans-serif";
  ctx.fillText("RAAHVUE", pad, pad + 6);
  ctx.fillStyle = MUTED;
  ctx.font = story ? "600 22px system-ui, sans-serif" : "600 18px system-ui, sans-serif";
  ctx.fillText("A Shenick Jain Product", pad, pad + (story ? 38 : 32));

  ctx.fillStyle = TEXT;
  ctx.font = story ? "800 78px system-ui, sans-serif" : "800 46px system-ui, sans-serif";
  const titleLines = wrapText(ctx, model.title, width - pad * 2);
  let y = pad + (story ? 128 : 86);
  titleLines.slice(0, 2).forEach((line) => {
    ctx.fillText(line, pad, y);
    y += story ? 86 : 52;
  });

  ctx.fillStyle = MUTED;
  ctx.font = story ? "600 26px system-ui, sans-serif" : "600 20px system-ui, sans-serif";
  ctx.fillText("Road journey card", pad, y);
  y += story ? 28 : 18;

  const tiles = [
    model.distanceText ? { label: "Distance", value: model.distanceText } : null,
    model.durationText ? { label: "Duration", value: model.durationText } : null,
    model.departText ? { label: "Depart", value: model.departText } : null,
    model.arriveText ? { label: "Arrive", value: model.arriveText } : null,
  ].filter((v): v is { label: string; value: string } => !!v);
  if (tiles.length) {
    const gap = 12;
    const tileW = (width - pad * 2 - gap * (tiles.length - 1)) / tiles.length;
    const tileH = story ? 118 : 78;
    tiles.forEach((tile, i) => {
      const tx = pad + i * (tileW + gap);
      ctx.fillStyle = PANEL;
      roundRect(ctx, tx, y, tileW, tileH, 18);
      ctx.fill();
      ctx.fillStyle = MUTED;
      ctx.font = story ? "700 18px system-ui, sans-serif" : "700 14px system-ui, sans-serif";
      ctx.fillText(tile.label.toUpperCase(), tx + 16, y + (story ? 34 : 24));
      ctx.fillStyle = TEXT;
      ctx.font = story ? "800 34px system-ui, sans-serif" : "800 24px system-ui, sans-serif";
      ctx.fillText(tile.value, tx + 16, y + (story ? 82 : 56));
    });
    y += tileH + (story ? 24 : 16);
  }

  ctx.font = "500 18px system-ui, sans-serif";
  const attrLines = model.attribution.flatMap((line) => wrapText(ctx, line, width - pad * 2));
  const ctaH = story ? 128 : 84;
  const footerH = ctaH + 18 + attrLines.length * (story ? 24 : 20) + (story ? 36 : 28);
  const bottom = height - pad;
  const contentBottom = bottom - footerH;

  const chips: CardChip[] = [
    ...model.originChips.map((chip) => ({ label: `${model.origin} · ${chip.label}`, value: chip.value })),
    ...model.destChips.map((chip) => ({ label: `${model.destination} · ${chip.label}`, value: chip.value })),
  ];
  const chipCols = 2;
  const chipGap = story ? 16 : 10;
  const chipW = (width - pad * 2 - chipGap) / chipCols;
  const chipH = story ? 118 : 78;
  const chipRows = Math.max(1, Math.ceil(Math.max(chips.length, 1) / chipCols));
  const chipsBlock = (story ? 36 : 26) + chipRows * chipH + (chipRows - 1) * chipGap;
  const stopsH = story ? 108 : 84;
  const notesH = story && model.notes.length ? Math.min(3, model.notes.length) * 28 + 8 : 0;
  const mapH = Math.max(story ? 280 : 150, contentBottom - y - stopsH - chipsBlock - notesH - (story ? 28 : 16));

  drawMiniMap(ctx, model, pad, y, width - pad * 2, mapH, story);
  y += mapH + (story ? 18 : 10);
  y += drawStops(ctx, model, pad, y, width - pad * 2, story);
  y += story ? 10 : 12;

  ctx.fillStyle = CYAN;
  ctx.font = story ? "700 22px system-ui, sans-serif" : "700 16px system-ui, sans-serif";
  ctx.fillText("LIVE READINGS", pad, y + (story ? 22 : 16));
  y += story ? 34 : 24;
  if (!chips.length) {
    ctx.fillStyle = MUTED;
    ctx.font = story ? "500 24px system-ui, sans-serif" : "500 18px system-ui, sans-serif";
    ctx.fillText("No matching live fog, smoke or air-quality chip.", pad, y + 28);
    y += chipH;
  } else {
    chips.forEach((chip, i) => {
      const col = i % chipCols;
      const row = Math.floor(i / chipCols);
      drawChip(ctx, chip, pad + col * (chipW + chipGap), y + row * (chipH + chipGap), chipW, chipH, story);
    });
    y += chipRows * chipH + (chipRows - 1) * chipGap;
  }

  if (story && model.notes.length) {
    y += 16;
    ctx.fillStyle = AMBER;
    ctx.font = "500 20px system-ui, sans-serif";
    model.notes.slice(0, 3).forEach((note) => {
      wrapText(ctx, note, width - pad * 2).slice(0, 1).forEach((line) => {
        ctx.fillText(line, pad, y + 18);
        y += 26;
      });
    });
  }

  const ctaY = bottom - attrLines.length * (story ? 24 : 20) - (story ? 28 : 22) - ctaH;
  ctx.fillStyle = CYAN;
  roundRect(ctx, pad, ctaY, width - pad * 2, ctaH, 22);
  ctx.fill();
  ctx.fillStyle = "#001018";
  ctx.font = story ? "700 26px system-ui, sans-serif" : "700 18px system-ui, sans-serif";
  ctx.fillText("Plan yours at", pad + 28, ctaY + (story ? 48 : 32));
  ctx.font = story ? "800 44px system-ui, sans-serif" : "800 28px system-ui, sans-serif";
  ctx.fillText("raahvue.pages.dev", pad + 28, ctaY + (story ? 98 : 64));

  let ay = ctaY + ctaH + (story ? 28 : 20);
  ctx.fillStyle = MUTED;
  ctx.font = story ? "500 18px system-ui, sans-serif" : "500 14px system-ui, sans-serif";
  attrLines.forEach((line) => {
    ctx.fillText(line, pad, ay);
    ay += story ? 24 : 20;
  });
  ctx.fillStyle = MUTED;
  ctx.font = story ? "500 16px system-ui, sans-serif" : "500 13px system-ui, sans-serif";
  ctx.fillText(`Card drawn ${model.generatedAtIST}`, pad, bottom);
}

export async function canvasPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Could not render the journey card image.");
  return blob;
}
