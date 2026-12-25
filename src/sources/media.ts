import type { FrameSource } from "../types";

const VIDEO_EXT = /\.(mp4|mov|webm|m4v|ogg|ogv|mkv)$/i;
const IMAGE_EXT = /\.(jpe?g|png|gif|webp|bmp|heic|heif|avif|svg)$/i;
const VIDEO_LOAD_MS = 12000;

export type MediaKind = "video" | "image";

export function fileExtension(name: string): string {
  const match = /\.[a-z0-9]+$/i.exec(name.trim());
  return match ? match[0].toLowerCase() : "";
}

/** Detect video even when mobile browsers leave `file.type` empty. */
export function isVideoFile(file: { name: string; type: string }): boolean {
  if (file.type.startsWith("video/")) return true;
  if (file.type.startsWith("image/")) return false;
  return VIDEO_EXT.test(file.name);
}

export function isImageFile(file: { name: string; type: string }): boolean {
  if (file.type.startsWith("image/")) return true;
  if (file.type.startsWith("video/")) return false;
  return IMAGE_EXT.test(file.name);
}

export function classifyMediaFile(file: { name: string; type: string; size: number }): MediaKind {
  if (!file.size) {
    throw new Error("That file is empty. Choose a photo or video.");
  }
  if (isVideoFile(file)) return "video";
  if (isImageFile(file)) return "image";
  if (!file.type && !fileExtension(file.name)) return "image";
  throw new Error("Choose a photo or video file. Documents such as PDF or text cannot be opened.");
}

function waitForVideo(video: HTMLVideoElement, timeoutMs: number): Promise<void> {
  if (video.readyState >= 2 && video.videoWidth > 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeEventListener("loadedmetadata", onReady);
      video.removeEventListener("loadeddata", onReady);
      video.removeEventListener("error", onError);
      if (error) reject(error);
      else resolve();
    };
    const onReady = () => {
      if (video.videoWidth > 0 || video.readyState >= 1) finish();
    };
    const onError = () => {
      finish(new Error("Could not read that video. The codec may be unsupported in this browser."));
    };
    const timer = window.setTimeout(() => {
      finish(new Error("Timed out while reading that video. Try a shorter MP4 or WebM clip."));
    }, timeoutMs);
    video.addEventListener("loadedmetadata", onReady);
    video.addEventListener("loadeddata", onReady);
    video.addEventListener("error", onError);
  });
}

export async function loadMediaFile(
  file: File,
  video: HTMLVideoElement,
): Promise<FrameSource> {
  const kind = classifyMediaFile(file);
  const url = URL.createObjectURL(file);
  if (kind === "video") {
    // Probe on a detached element so a bad clip cannot clobber an active camera
    // that is still bound to the shared #vid element.
    const player = document.createElement("video");
    player.muted = true;
    player.playsInline = true;
    player.preload = "auto";
    player.loop = true;
    player.setAttribute("playsinline", "");
    player.setAttribute("webkit-playsinline", "");
    player.className = "decode-video";
    player.setAttribute("aria-hidden", "true");
    // iOS Safari often refuses to decode frames from a detached <video>.
    // Keep the player in the document, matching the live camera element.
    document.body.appendChild(player);
    player.src = url;
    const release = () => {
      player.pause();
      player.removeAttribute("src");
      player.load();
      player.remove();
      if (video.src === url) {
        video.pause();
        video.removeAttribute("src");
        video.load();
      }
      URL.revokeObjectURL(url);
    };
    try {
      await waitForVideo(player, VIDEO_LOAD_MS);
      await player.play();
      if (!player.videoWidth) {
        throw new Error("Could not read that video. The codec may be unsupported in this browser.");
      }
    } catch (error) {
      release();
      throw error instanceof Error
        ? error
        : new Error("Could not read that video. The codec may be unsupported in this browser.");
    }
    return {
      kind: "video",
      label: file.name,
      element: player,
      width: () => player.videoWidth,
      height: () => player.videoHeight,
      stop: release,
    };
  }
  const img = new Image();
  img.decoding = "async";
  await new Promise<void>((resolve, reject) => {
    img.onload = () => {
      if (!img.naturalWidth || !img.naturalHeight) {
        URL.revokeObjectURL(url);
        reject(new Error("Could not read that image."));
        return;
      }
      resolve();
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not read that image."));
    };
    img.src = url;
  });
  return {
    kind: "image",
    label: file.name,
    element: img,
    width: () => img.naturalWidth,
    height: () => img.naturalHeight,
    stop: () => URL.revokeObjectURL(url),
  };
}
