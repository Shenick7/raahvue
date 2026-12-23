import type { Detection, HazardKind } from "./types";

type CocoModel = {
  detect: (
    input: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement,
    maxNumBoxes?: number,
    minScore?: number,
  ) => Promise<Array<{ bbox: [number, number, number, number]; class: string; score: number }>>;
};

const KEEP: Record<string, { kind: HazardKind; label: string }> = {
  person: { kind: "person", label: "PEDESTRIAN" },
  bicycle: { kind: "bike", label: "BICYCLE" },
  car: { kind: "vehicle", label: "VEHICLE" },
  motorcycle: { kind: "bike", label: "MOTORCYCLE" },
  bus: { kind: "vehicle", label: "BUS" },
  truck: { kind: "vehicle", label: "TRUCK" },
  bird: { kind: "animal", label: "ANIMAL" },
  cat: { kind: "animal", label: "ANIMAL" },
  dog: { kind: "animal", label: "ANIMAL" },
  horse: { kind: "animal", label: "ANIMAL" },
  sheep: { kind: "animal", label: "ANIMAL" },
  cow: { kind: "animal", label: "ANIMAL" },
};

export class MlDetector {
  private model: CocoModel | null = null;
  private loading: Promise<void> | null = null;
  status: "cv" | "loading" | "ml" | "offline" = "cv";
  private canvas = document.createElement("canvas");

  start(): void {
    if (this.loading || this.model) return;
    this.status = "loading";
    this.loading = this.load();
  }

  async detect(source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement): Promise<Detection[]> {
    if (!this.model) return [];
    const w = sourceWidth(source);
    const h = sourceHeight(source);
    if (!w || !h) return [];
    const scale = Math.min(1, 320 / Math.max(w, h));
    const dw = Math.max(32, Math.round(w * scale));
    const dh = Math.max(32, Math.round(h * scale));
    this.canvas.width = dw;
    this.canvas.height = dh;
    const ctx = this.canvas.getContext("2d", { alpha: false });
    if (!ctx) return [];
    ctx.drawImage(source, 0, 0, dw, dh);
    try {
      const preds = await this.model.detect(this.canvas, 12, 0.42);
      return preds.flatMap((p) => {
        const map = KEEP[p.class];
        if (!map) return [];
        return [{
          x: p.bbox[0] / dw,
          y: p.bbox[1] / dh,
          w: p.bbox[2] / dw,
          h: p.bbox[3] / dh,
          label: map.label,
          score: p.score,
          kind: map.kind,
          source: "ml" as const,
        }];
      });
    } catch {
      return [];
    }
  }

  private async load(): Promise<void> {
    try {
      const tf = await import("@tensorflow/tfjs");
      await initTfBackend(tf);
      const coco = await import("@tensorflow-models/coco-ssd");
      this.model = (await coco.load({ base: "lite_mobilenet_v2" })) as unknown as CocoModel;
      this.status = "ml";
    } catch {
      this.model = null;
      this.status = "offline";
    } finally {
      this.loading = null;
    }
  }
}

async function initTfBackend(tf: {
  setBackend: (name: string) => Promise<boolean>;
  ready: () => Promise<void>;
}): Promise<void> {
  try {
    const webglOk = await tf.setBackend("webgl");
    if (webglOk) {
      await tf.ready();
      return;
    }
  } catch {
    /* Fall through to CPU so a TF WebGL failure cannot break the app canvas. */
  }
  const cpuOk = await tf.setBackend("cpu");
  if (!cpuOk) throw new Error("TensorFlow.js backend unavailable");
  await tf.ready();
}

function sourceWidth(source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement): number {
  if (source instanceof HTMLVideoElement) return source.videoWidth;
  if (source instanceof HTMLImageElement) return source.naturalWidth;
  return source.width;
}

function sourceHeight(source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement): number {
  if (source instanceof HTMLVideoElement) return source.videoHeight;
  if (source instanceof HTMLImageElement) return source.naturalHeight;
  return source.height;
}
