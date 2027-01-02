import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";

// Vite emits the initial module, preload links and styles in the built document.
// Exclude optional lazy chunks (including ML) and all third-party requests.
const read = name => readFileSync("dist" + name);
const html = read("/index.html").toString();
const shareHtml = read("/share.html").toString();
const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(m => m[1]);
const shareAssets = [...shareHtml.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(m => m[1]);
if (!assets.some(a => a.endsWith(".js")) || !assets.some(a => a.endsWith(".css"))) {
  throw new Error("Incomplete application shell");
}
if (!shareAssets.some(a => a.endsWith(".js"))) {
  throw new Error("Incomplete share page shell");
}
// Also precache the lazy map chunk (not the 1.8 MB ML worker) so Route
// opens offline; tiles/forecasts still need internet and say so.
const mapAssets = readdirSync("dist/assets").filter(f => /^map-.*\.(js|css)$/.test(f)).map(f => "/assets/" + f);
const files = [...new Set(["/index.html", "/share.html", "/foggy-highway.jpg", "/manifest.webmanifest", "/favicon.svg",
  "/icons/icon-192.png", "/icons/icon-512.png", "/icons/apple-touch-icon.png", ...assets, ...shareAssets, ...mapAssets])];
const template = readFileSync("public/sw.js", "utf8");
const hash = createHash("sha256").update(template);
for (const file of files) hash.update(file).update(read(file));
writeFileSync("dist/sw.js", template.replace("__VERSION__", hash.digest("hex").slice(0, 20))
  .replace("/* shell */", JSON.stringify(files).slice(1, -1)));
