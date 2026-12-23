import { downloadBlob, pickRecorderMime } from "../capture";
import { t } from "../i18n";

export interface DashcamHud {
  speedKmh: number | null;
  visibility: string;
  condition: string;
}

export class DashcamRecorder {
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private raf = 0;
  private canvas = document.createElement("canvas");
  private source: HTMLCanvasElement | null = null;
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

    const draw = () => {
      const src = this.source;
      if (!src) return;
      const w = src.width || 1280;
      const h = src.height || 720;
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
      ctx.drawImage(src, 0, 0, w, h);
      this.lastHud = paintHud(ctx, w, h, hud());
      this.raf = requestAnimationFrame(draw);
    };

    try {
      draw();
      const stream = this.canvas.captureStream(24);
      const mime = pickRecorderMime();
      this.chunks = [];
      this.rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      this.rec.ondataavailable = (e) => {
        if (e.data.size) this.chunks.push(e.data);
      };
      this.rec.onerror = () => {
        this.stopLoop();
      };
      this.rec.start(250);
      this.startedAt = performance.now();
    } catch (err) {
      this.stopLoop();
      this.rec = null;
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
    rec.stream.getTracks().forEach((track) => track.stop());
    this.rec = null;
    if (!blob.size) throw new Error(t("dashcamFail"));
    const ext = blob.type.includes("mp4") ? "mp4" : "webm";
    downloadBlob(blob, `raahvue-dashcam-${Date.now()}.${ext}`);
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
  ctx.save();
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  ctx.fillRect(16, h - 78, Math.min(w - 32, 560), 58);
  ctx.fillStyle = "#38BDF8";
  ctx.font = "700 18px ui-sans-serif, system-ui, sans-serif";
  ctx.fillText("RAAHVUE", 28, h - 52);
  ctx.fillStyle = "#F8FAFC";
  ctx.font = "600 16px ui-sans-serif, system-ui, sans-serif";
  ctx.fillText(line, 28, h - 30);
  ctx.restore();
  return `RAAHVUE ${line}`;
}
