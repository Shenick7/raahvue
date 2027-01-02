import { downloadBlob } from "../capture";
import { isAppleTouch } from "./net";

export function canShareFiles(file: File): boolean {
  try {
    return typeof navigator.share === "function" && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

export async function shareJourneyCard(blob: Blob, filename: string, title: string, text: string): Promise<"shared" | "downloaded" | "opened"> {
  const file = new File([blob], filename, { type: "image/png" });
  if (canShareFiles(file)) {
    try {
      await navigator.share({ files: [file], title, text });
      return "shared";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") throw err;
    }
  }
  downloadBlob(blob, filename);
  return isAppleTouch() ? "opened" : "downloaded";
}
