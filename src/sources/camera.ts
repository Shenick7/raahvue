import type { FrameSource } from "../types";

export interface CameraCaps {
  devices: MediaDeviceInfo[];
  zoom: { min: number; max: number; step: number } | null;
  torch: boolean;
}

export class CameraSession {
  readonly video: HTMLVideoElement;
  stream: MediaStream | null = null;
  deviceId: string | null = null;
  facing: "environment" | "user" = "environment";
  zoom = 1;
  torchOn = false;
  caps: CameraCaps = { devices: [], zoom: null, torch: false };

  private generation = 0;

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
    const video: MediaTrackConstraints = {
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      frameRate: { ideal: 30 },
    };
    if (this.deviceId) video.deviceId = { exact: this.deviceId };
    else video.facingMode = { ideal: this.facing };
    const stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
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
      throw error;
    }
    const track = stream.getVideoTracks()[0];
    const settings = track?.getSettings();
    if (settings?.deviceId) this.deviceId = settings.deviceId;
    if (this.caps.zoom) this.zoom = this.caps.zoom.min;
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
    this.generation++;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.torchOn = false;
  }
}
