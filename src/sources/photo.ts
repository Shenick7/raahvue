import type { FrameSource } from "../types";

export const FOG_PHOTO_URL = "/foggy-highway.jpg";

export async function loadFoggyRoadPhoto(): Promise<FrameSource> {
  const img = new Image();
  img.decoding = "async";
  img.src = FOG_PHOTO_URL;
  await img.decode();
  if (!img.naturalWidth) throw new Error("Could not load the foggy road photo.");
  return {
    kind: "image",
    label: "Foggy road photo",
    element: img,
    width: () => img.naturalWidth,
    height: () => img.naturalHeight,
    stop: () => undefined,
  };
}
