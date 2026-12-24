import type { FrameSource } from "../types";

export interface CameraCaps {
  devices: MediaDeviceInfo[];
  zoom: { min: number; max: number; step: number } | null;
  torch: boolean;
}

const FALLBACK_ERRORS = new Set([
  "OverconstrainedError",
  "NotFoundError",
  "DevicesNotFoundError",
]);

export function cameraErrorName(error: unknown): string {
  if (error && typeof error === "object" && "name" in error) {
    return String((error as { name: unknown }).name || "");
  }
  return "";
}

/** Map getUserMedia failures to clear, actionable English. */
export function formatCameraError(error: unknown): string {
  const name = cameraErrorName(error);
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "Camera access was blocked. Allow camera access in your browser settings, or upload a photo or video instead.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No camera was found. Connect a camera, or upload a photo or video instead.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "The camera is busy or could not start. Close another app that is using the camera, then try again.";
  }
  if (name === "OverconstrainedError") {
    return "This camera cannot use the requested settings. Try the other camera, or upload a photo or video instead.";
  }
  if (name === "SecurityError") {
    return "Camera access needs a secure connection. Open RaahVue over HTTPS, or upload a photo or video instead.";
  }
  if (error instanceof Error && error.message) return error.message;
  return "Could not start the camera. Allow camera access, or upload a photo or video instead.";
}

function canFallback(error: unknown): boolean {
  return FALLBACK_ERRORS.has(cameraErrorName(error));
}

export class CameraSession {
  readonly video: HTMLVideoElement;
  stream: MediaStream | null = null;
  deviceId: string | null = null;
  facing: "environment" | "user" = "environment";
  zoom = 1;
  torchOn = false;
  caps: CameraCaps = { devices: [], zoom: null, torch: false };
  onInterrupted: (() => void) | null = null;

  private generation = 0;
  private stopping = false;

  constructor(video: HTMLVideoElement) {
    this.video = video;
  }

  async start(opts?: { deviceId?: string; facing?: "environment" | "user" }): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Camera API is not available. Open this page over HTTPS in Safari or Chrome.");
    }
    this.stop();
    const generation = this.generation;
    if (opts?.facing) this.deviceId = null;
    if (opts?.facing) this.facing = opts.facing;
    if (opts?.deviceId) this.deviceId = opts.deviceId;
    const mobile = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
    const preferred: MediaTrackConstraints = {
      width: { ideal: mobile ? 1280 : 1920 },
      height: { ideal: mobile ? 720 : 1080 },
      frameRate: { ideal: mobile ? 24 : 30 },
    };
    if (this.deviceId) preferred.deviceId = { exact: this.deviceId };
    else preferred.facingMode = { ideal: this.facing };

    const attempts: MediaStreamConstraints[] = [
      { video: preferred, audio: false },
      { video: { facingMode: { ideal: this.facing } }, audio: false },
      { video: true, audio: false },
    ];

    let stream: MediaStream | null = null;
    let lastError: unknown;
    for (let i = 0; i < attempts.length; i++) {
      try {
        stream = await navigator.mediaDevices.getUserMedia(attempts[i]);
        lastError = undefined;
        break;
      } catch (error) {
        lastError = error;
        if (generation !== this.generation) throw new Error("Camera request cancelled", { cause: error });
        if (!canFallback(error) || i === attempts.length - 1) {
          throw new Error(formatCameraError(error), { cause: error });
        }
      }
    }
    if (!stream) throw new Error(formatCameraError(lastError), { cause: lastError });
    if (generation !== this.generation) {
      stream.getTracks().forEach(track => track.stop());
      throw new Error("Camera request cancelled");
    }
    this.stream = stream;
    this.video.srcObject = stream;
    this.video.muted = true;
    this.video.playsInline = true;
    try {
      await this.video.play();
      await this.refreshCaps();
      if (generation !== this.generation) throw new Error("Camera request cancelled");
    } catch (error) {
      if (generation === this.generation) this.stop();
      throw error instanceof Error ? error : new Error(formatCameraError(error), { cause: error });
    }
    const track = stream.getVideoTracks()[0];
    const settings = track?.getSettings();
    if (settings?.deviceId) this.deviceId = settings.deviceId;
    if (this.caps.zoom) this.zoom = this.caps.zoom.min;
    if (track) {
      track.onended = () => {
        if (this.stopping || generation !== this.generation) return;
        this.onInterrupted?.();
      };
    }
  }

  async refreshCaps(): Promise<void> {
    const generation = this.generation;
    const devices = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === "videoinput");
    const track = this.stream?.getVideoTracks()[0];
    if (generation !== this.generation) throw new Error("Camera request cancelled");
    const c = track?.getCapabilities?.() as MediaTrackCapabilities & {
      zoom?: { min: number; max: number; step: number };
      torch?: boolean;
    };
    this.caps = {
      devices,
      zoom: c?.zoom ? { min: c.zoom.min, max: c.zoom.max, step: c.zoom.step || 0.1 } : null,
      torch: Boolean(c?.torch),
    };
  }

  async setZoom(z: number): Promise<void> {
    const track = this.stream?.getVideoTracks()[0];
    if (!track || !this.caps.zoom) return;
    const zoom = Math.min(this.caps.zoom.max, Math.max(this.caps.zoom.min, z));
    this.zoom = zoom;
    await track.applyConstraints({ advanced: [{ zoom } as MediaTrackConstraintSet] });
  }

  async setTorch(on: boolean): Promise<void> {
    const track = this.stream?.getVideoTracks()[0];
    if (!track || !this.caps.torch) return;
    this.torchOn = on;
    await track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
  }

  async cycleCamera(): Promise<void> {
    await this.refreshCaps();
    const list = this.caps.devices;
    if (list.length < 2) {
      this.facing = this.facing === "environment" ? "user" : "environment";
      this.deviceId = null;
      await this.start({ facing: this.facing });
      return;
    }
    const idx = Math.max(0, list.findIndex((d) => d.deviceId === this.deviceId));
    const next = list[(idx + 1) % list.length];
    this.deviceId = next.deviceId;
    await this.start({ deviceId: next.deviceId });
  }

  asSource(): FrameSource {
    return {
      kind: "camera",
      label: "Live camera",
      element: this.video,
      width: () => this.video.videoWidth,
      height: () => this.video.videoHeight,
      stop: () => this.stop(),
    };
  }

  stop(): void {
    this.stopping = true;
    this.generation++;
    this.stream?.getTracks().forEach((t) => {
      t.onended = null;
      t.stop();
    });
    this.stream = null;
    this.video.srcObject = null;
    this.torchOn = false;
    this.stopping = false;
  }
}
