import { isAndroid, isAppleTouch } from "./net";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
}

let deferred: BeforeInstallPromptEvent | null = null;

export function isStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean };
  return window.matchMedia("(display-mode: standalone)").matches || nav.standalone === true;
}

export function watchInstall(): void {
  if (isStandalone()) {
    document.getElementById("btnInstall")?.classList.add("hidden");
    document.getElementById("iosGuide")?.classList.add("hidden");
    document.body.classList.remove("guide-open");
    return;
  }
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

export async function promptInstall(): Promise<"prompted" | "ios" | "android" | "manual" | "standalone"> {
  if (isStandalone()) return "standalone";
  if (deferred) {
    await deferred.prompt();
    deferred = null;
    return "prompted";
  }
  if (isAppleTouch()) return "ios";
  if (isAndroid()) return "android";
  return "manual";
}
