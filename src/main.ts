import "./styles.css";
import { boot } from "./app";
import { bootLiveIntel } from "./suite/liveIntel";

bootLiveIntel();
boot().catch((err: unknown) => {
  const el = document.getElementById("landErr");
  if (el) el.textContent = err instanceof Error ? err.message : String(err);
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
}
