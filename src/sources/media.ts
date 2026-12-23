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
    const release = () => {
      if (video.src === url) {
        video.pause();
        video.removeAttribute("src");
        video.load();
      }
      URL.revokeObjectURL(url);
    };
    try {
      await video.play();
      if (!video.videoWidth || video.src !== url) throw new Error("Could not read that video.");
    } catch (error) {
      release();
      throw error;
    }
    return {
      kind: "video",
      label: file.name,
      element: video,
      width: () => video.videoWidth,
      height: () => video.videoHeight,
      stop: release,
    };
  }
  const img = new Image();
  img.decoding = "async";
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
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
