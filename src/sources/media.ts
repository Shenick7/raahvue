import type { FrameSource } from "../types";

export async function loadMediaFile(
  file: File,
  video: HTMLVideoElement,
): Promise<FrameSource> {
  const url = URL.createObjectURL(file);
  if (file.type.startsWith("video/")) {
    video.pause();
    video.srcObject = null;
    video.src = url;
    video.loop = true;
    video.muted = true;
    video.playsInline = true;
    await video.play().catch(() => undefined);
    await waitVideo(video);
    return {
      kind: "video",
      label: file.name,
      element: video,
      width: () => video.videoWidth,
      height: () => video.videoHeight,
      stop: () => {
        video.pause();
        video.removeAttribute("src");
        video.load();
        URL.revokeObjectURL(url);
      },
    };
  }
  const img = new Image();
  img.decoding = "async";
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("Could not read that image."));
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

function waitVideo(video: HTMLVideoElement): Promise<void> {
  if (video.readyState >= 2 && video.videoWidth) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const ok = () => {
      cleanup();
      resolve();
    };
    const bad = () => {
      cleanup();
      reject(new Error("Could not read that video."));
    };
    const cleanup = () => {
      video.removeEventListener("loadeddata", ok);
      video.removeEventListener("error", bad);
    };
    video.addEventListener("loadeddata", ok);
    video.addEventListener("error", bad);
  });
}
