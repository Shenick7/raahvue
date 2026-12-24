import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

// Vite emits the initial module, preload links and styles in the built document.
// Exclude optional lazy chunks (including ML) and all third-party requests.
const read = name => readFileSync("dist" + name);
const html = read("/index.html").toString();
const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(m => m[1]);
if (!assets.some(a => a.endsWith(".js")) || !assets.some(a => a.endsWith(".css"))) {
  throw new Error("Incomplete application shell");
}
const files = [...new Set(["/index.html", "/foggy-highway.jpg", "/manifest.webmanifest", "/favicon.svg",
  "/icons/icon-192.png", "/icons/icon-512.png", "/icons/apple-touch-icon.png", ...assets])];
const template = readFileSync("public/sw.js", "utf8");
const hash = createHash("sha256").update(template);
for (const file of files) hash.update(file).update(read(file));
writeFileSync("dist/sw.js", template.replace("__VERSION__", hash.digest("hex").slice(0, 20))
  .replace("/* shell */", JSON.stringify(files).slice(1, -1)));
