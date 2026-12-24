/** iPhone, iPad, and iPadOS desktop-UA devices. */
export function isAppleMobile(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/iP(hone|ad|od)/.test(ua)) return true;
  return navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
}

/** Phones and other constrained devices where a second WebGL context is risky. */
export function isConstrainedMobile(): boolean {
  if (typeof navigator === "undefined") return false;
  if (isAppleMobile()) return true;
  const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const narrow = typeof window !== "undefined" && Math.min(window.innerWidth, window.innerHeight) <= 500;
  return coarse || narrow || (typeof mem === "number" && mem <= 4);
}

/** Live camera on iOS Safari must not start a second TF.js WebGL context. */
export function skipHeavyObjectModel(): boolean {
  return isAppleMobile();
}

export function intelIntervalMs(): number {
  return isConstrainedMobile() ? 280 : 120;
}

export function mlIntervalMs(): number {
  return isConstrainedMobile() ? 720 : 480;
}
