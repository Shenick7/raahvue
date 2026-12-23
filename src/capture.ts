export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const apple = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (apple) {
    window.open(url, "_blank", "noopener");
  } else {
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  setTimeout(() => URL.revokeObjectURL(url), apple ? 60000 : 8000);
}

export async function snapshotCanvas(canvas: HTMLCanvasElement, name: string): Promise<void> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Snapshot failed.");
  downloadBlob(blob, name);
}

export async function snapshotSideBySide(
  raw: CanvasImageSource,
  enhanced: HTMLCanvasElement,
  name: string,
): Promise<void> {
  const w = enhanced.width;
  const h = enhanced.height;
  const out = document.createElement("canvas");
  out.width = w * 2;
  out.height = h;
  const ctx = out.getContext("2d");
  if (!ctx) throw new Error("2D canvas unavailable");
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(raw, 0, 0, w, h);
  ctx.drawImage(enhanced, w, 0, w, h);
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  ctx.fillRect(16, 16, 92, 32);
  ctx.fillRect(w + 16, 16, 148, 32);
  ctx.fillStyle = "#FFB300";
  ctx.font = "700 16px system-ui, sans-serif";
  ctx.fillText("RAW", 28, 38);
  ctx.fillText("ENHANCED", w + 28, 38);
  const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Side-by-side export failed.");
  downloadBlob(blob, name);
}

export function pickRecorderMime(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const apple = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const types = apple
    ? ["video/mp4", "video/mp4;codecs=avc1", "video/webm;codecs=vp8", "video/webm"]
    : ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];
  return types.find((type) => {
    try {
      return MediaRecorder.isTypeSupported(type);
    } catch {
      return false;
    }
  }) || "";
}

export class CanvasRecorder {
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  startedAt = 0;

  get active(): boolean {
    return this.rec?.state === "recording";
  }

  start(canvas: HTMLCanvasElement): void {
    if (this.active) return;
    if (typeof canvas.captureStream !== "function" || typeof MediaRecorder === "undefined") {
      throw new Error("Recording is not available in this browser.");
    }
    const stream = canvas.captureStream(30);
    const mime = pickRecorderMime();
    this.chunks = [];
    this.rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    this.rec.ondataavailable = (e) => {
      if (e.data.size) this.chunks.push(e.data);
    };
    this.rec.start(250);
    this.startedAt = performance.now();
  }

  async stop(): Promise<Blob> {
    const rec = this.rec;
    if (!rec) throw new Error("Recorder is not running.");
    const blob = await new Promise<Blob>((resolve, reject) => {
      rec.onstop = () => {
        const type = rec.mimeType || "video/webm";
        resolve(new Blob(this.chunks, { type }));
      };
      rec.onerror = () => reject(new Error("Recording failed."));
      rec.stop();
    });
    rec.stream.getTracks().forEach((t) => t.stop());
    this.rec = null;
    if (!blob.size) throw new Error("Recording produced an empty file. Try again.");
    return blob;
  }

  abort(): void {
    const rec = this.rec;
    this.rec = null;
    this.chunks = [];
    if (!rec) return;
    rec.ondataavailable = null;
    rec.onerror = null;
    rec.onstop = null;
    try {
      if (rec.state !== "inactive") rec.stop();
    } catch {
      /* ignore */
    }
    rec.stream.getTracks().forEach((t) => t.stop());
  }
}
