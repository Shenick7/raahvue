import { downloadBlob, pickRecorderMime } from "../capture";
import { t } from "../i18n";

export interface DashcamHud {
  speedKmh: number | null;
  visibility: string;
  condition: string;
}

export interface DashcamHudBox {
  x: number;
  y: number;
  w: number;
  h: number;
  pad: number;
  titleSize: number;
  lineSize: number;
}

/** HUD geometry that stays inside narrow portrait frames such as 390px. */
export function dashcamHudBox(frameW: number, frameH: number): DashcamHudBox {
  const w = Math.max(1, frameW);
  const h = Math.max(1, frameH);
  const pad = Math.max(8, Math.min(16, Math.round(w * 0.03)));
  const boxW = Math.max(1, w - pad * 2);
  const boxH = w < 480 ? 62 : 58;
  return {
    x: pad,
    y: Math.max(0, h - boxH - pad),
    w: boxW,
    h: boxH,
    pad,
    titleSize: w < 420 ? 15 : 18,
    lineSize: w < 420 ? 12 : 16,
  };
}

export function fitHudLine(
  text: string,
  maxWidth: number,
  measure: (value: string) => number,
): string {
  if (measure(text) <= maxWidth) return text;
  const ellipsis = "…";
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = text.slice(0, mid).trimEnd() + ellipsis;
    if (measure(candidate) <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return (text.slice(0, lo).trimEnd() || text.slice(0, 1)) + ellipsis;
}

export class DashcamRecorder {
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private raf = 0;
  private canvas = document.createElement("canvas");
  private source: HTMLCanvasElement | null = null;
  private stream: MediaStream | null = null;
  private lockW = 0;
  private lockH = 0;
  onError: ((error: Error) => void) | null = null;
  lastHud = "";
  startedAt = 0;

  get active(): boolean {
    return this.rec?.state === "recording";
  }

  get frame(): HTMLCanvasElement {
    return this.canvas;
  }

  start(source: HTMLCanvasElement, hud: () => DashcamHud): void {
    if (this.active) return;
    this.stopLoop();
    this.source = source;
    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error(t("dashcamFail"));
    if (typeof this.canvas.captureStream !== "function") throw new Error(t("dashcamFail"));
    if (typeof MediaRecorder === "undefined") throw new Error(t("dashcamFail"));

    this.lockW = source.width || 1280;
    this.lockH = source.height || 720;
    this.canvas.width = this.lockW;
    this.canvas.height = this.lockH;

    const draw = () => {
      const src = this.source;
      if (!src) return;
      const w = this.lockW;
      const h = this.lockH;
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, w, h);
      const sw = src.width || w;
      const sh = src.height || h;
      const scale = Math.min(w / Math.max(1, sw), h / Math.max(1, sh));
      const dw = Math.max(1, Math.round(sw * scale));
      const dh = Math.max(1, Math.round(sh * scale));
      const dx = Math.round((w - dw) / 2);
      const dy = Math.round((h - dh) / 2);
      ctx.drawImage(src, 0, 0, sw, sh, dx, dy, dw, dh);
      this.lastHud = paintHud(ctx, w, h, hud());
      this.raf = requestAnimationFrame(draw);
    };

    try {
      draw();
      const stream = this.canvas.captureStream(24);
      this.stream = stream;
      const mime = pickRecorderMime();
      this.chunks = [];
      this.rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      this.rec.ondataavailable = (e) => {
        if (e.data.size) this.chunks.push(e.data);
      };
      this.rec.onerror = () => {
        const error = new Error(t("dashcamFail"));
        this.teardown(false);
        this.onError?.(error);
      };
      this.rec.start(250);
      this.startedAt = performance.now();
    } catch (err) {
      this.teardown(false);
      throw err instanceof Error ? err : new Error(t("dashcamFail"));
    }
  }

  async stop(): Promise<void> {
    const rec = this.rec;
    this.stopLoop();
    if (!rec) return;
    const blob = await new Promise<Blob>((resolve, reject) => {
      rec.onstop = () => resolve(new Blob(this.chunks, { type: rec.mimeType || "video/webm" }));
      rec.onerror = () => reject(new Error(t("dashcamFail")));
      try {
        if (rec.state !== "inactive") rec.stop();
        else resolve(new Blob(this.chunks, { type: rec.mimeType || "video/webm" }));
      } catch (err) {
        reject(err instanceof Error ? err : new Error(t("dashcamFail")));
      }
    });
    this.releaseStream();
    this.rec = null;
    if (!blob.size) throw new Error("Dashcam recording produced an empty file. Try again.");
    const ext = blob.type.includes("mp4") ? "mp4" : "webm";
    downloadBlob(blob, `raahvue-dashcam-${Date.now()}.${ext}`);
  }

  abort(): void {
    this.teardown(true);
  }

  private teardown(discard: boolean): void {
    this.stopLoop();
    const rec = this.rec;
    this.rec = null;
    if (rec) {
      rec.ondataavailable = null;
      rec.onerror = null;
      rec.onstop = null;
      try {
        if (rec.state !== "inactive") rec.stop();
      } catch {
        /* ignore */
      }
    }
    this.releaseStream();
    if (discard) this.chunks = [];
  }

  private releaseStream(): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
  }

  private stopLoop(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.source = null;
  }
}

function paintHud(ctx: CanvasRenderingContext2D, w: number, h: number, hud: DashcamHud): string {
  const stamp = new Date().toLocaleString();
  const speed = hud.speedKmh == null ? "--" : String(hud.speedKmh);
  const line = `${stamp}   ${speed} km/h   ${hud.condition} ${hud.visibility}`;
  const box = dashcamHudBox(w, h);
  ctx.save();
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  ctx.fillRect(box.x, box.y, box.w, box.h);
  const textX = box.x + 12;
  const maxText = Math.max(8, box.w - 24);
  ctx.fillStyle = "#38BDF8";
  ctx.font = `700 ${box.titleSize}px ui-sans-serif, system-ui, sans-serif`;
  ctx.fillText("RAAHVUE", textX, box.y + box.titleSize + 8);
  ctx.fillStyle = "#F8FAFC";
  let lineSize = box.lineSize;
  ctx.font = `600 ${lineSize}px ui-sans-serif, system-ui, sans-serif`;
  while (lineSize > 10 && ctx.measureText(line).width > maxText) {
    lineSize -= 1;
    ctx.font = `600 ${lineSize}px ui-sans-serif, system-ui, sans-serif`;
  }
  const fitted = fitHudLine(line, maxText, (value) => ctx.measureText(value).width);
  ctx.fillText(fitted, textX, box.y + box.h - 12);
  ctx.restore();
  return `RAAHVUE ${fitted}`;
}
