import { isAndroid, isAppleTouch } from "./net";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
}

let deferred: BeforeInstallPromptEvent | null = null;

export function watchInstall(): void {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    document.getElementById("btnInstall")?.classList.add("hidden");
  });
}

export function isIos(): boolean {
  return isAppleTouch();
}

export async function promptInstall(): Promise<"prompted" | "ios" | "android" | "manual"> {
  if (deferred) {
    await deferred.prompt();
    deferred = null;
    return "prompted";
  }
  if (isAppleTouch()) return "ios";
  if (isAndroid()) return "android";
  return "manual";
}
