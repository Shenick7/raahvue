export async function fetchJson<T>(url: string, timeoutMs = 10000): Promise<T> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(httpErrorMessage(res.status));
    return (await res.json()) as T;
  } catch (err) {
    if (isAbortError(err)) throw new Error("The weather or route service took too long. Try again.", { cause: err });
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

function httpErrorMessage(status: number): string {
  if (status === 429) return "The free weather or route service is busy. Wait a moment and try again.";
  if (status >= 500) return "The weather or route service is temporarily unavailable. Try again.";
  return `The weather or route request failed (${status}). Try again.`;
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = "name" in err ? String(err.name) : "";
  const message = "message" in err ? String(err.message) : "";
  return name === "AbortError" || /abort/i.test(message);
}

export function isAppleTouch(): boolean {
  const ua = navigator.userAgent;
  const iOS = /iphone|ipad|ipod/i.test(ua);
  const iPadOs = navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  return iOS || iPadOs;
}

export function isAndroid(): boolean {
  return /android/i.test(navigator.userAgent);
}
