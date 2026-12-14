import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const clientDir = resolve(
  process.cwd(),
  ".cloudflare/output/v0/workers/default/assets",
);
const assetsDir = resolve(clientDir, "assets");
const assets = readdirSync(assetsDir).filter((file) =>
  /\.(?:js|css|svg|ico|png|webp|woff2)$/.test(file),
);
const assetPaths = assets.map((file) => `/assets/${file}`);
const entry = assets.find((file) => /^index-[^/]+\.js$/.test(file));
if (!entry) throw new Error("Missing client entry for the offline shell");
// Cloudflare can emit separate client and SSR stylesheets.
const clientScript = readFileSync(resolve(assetsDir, entry), "utf8");
const stylesheet = assets.find(
  (file) =>
    /^styles-[^/]+\.css$/.test(file) &&
    clientScript.includes(`/assets/${file}`),
);
if (!stylesheet)
  throw new Error("Missing client stylesheet for the offline shell");
const shell = [
  "/manifest.webmanifest",
  "/icon.svg",
  "/icon-180.png",
  "/offline.html",
  ...assetPaths,
];

const offlineHtml = [
  "<!doctype html>",
  '<html lang="ja" class="dark" data-offline-shell>',
  "  <head>",
  '    <meta charset="utf-8" />',
  '    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />',
  '    <meta name="theme-color" content="#090a0b" />',
  '    <meta name="mobile-web-app-capable" content="yes" />',
  "    <title>Setline</title>",
  '    <link rel="manifest" href="/manifest.webmanifest" />',
  '    <link rel="apple-touch-icon" href="/icon-180.png" />',
  `    <link rel="stylesheet" href="/assets/${stylesheet}" />`,
  "  </head>",
  "  <body>",
  "    <div>オフラインのセッションを復元しています…</div>",
  `    <script type="module" src="/assets/${entry}"></script>`,
  "  </body>",
  "</html>",
].join("\n");
writeFileSync(resolve(clientDir, "offline.html"), offlineHtml);

writeFileSync(
  resolve(clientDir, "sw.js"),
  `const CACHE_NAME = "setline-shell-${createHash("sha256").update(JSON.stringify(shell)).digest("hex").slice(0, 16)}";\n` +
    `const APP_SHELL = ${JSON.stringify(shell)};\n` +
    `self.addEventListener("install", (event) => { event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL))); });\n` +
    `self.addEventListener("activate", (event) => { event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith("setline-shell-") && key !== CACHE_NAME).map((key) => caches.delete(key)))).then(() => self.clients.claim())); });\n` +
    `self.addEventListener("message", (event) => { if (event.data?.type === "SKIP_WAITING") self.skipWaiting(); });\n` +
    `const offlineFallback = () => caches.open(CACHE_NAME).then((cache) => cache.match("/offline.html")).then((response) => response ? new Response(response.body, { status: response.status, headers: response.headers }) : new Response("Offline shell unavailable", { status: 503, headers: { "Content-Type": "text/plain" } }));\n` +
    `self.addEventListener("fetch", (event) => { if (event.request.method !== "GET") return; const url = new URL(event.request.url); if (url.origin !== self.location.origin) return; if (event.request.mode === "navigate") { event.respondWith(fetch(event.request).catch(offlineFallback)); return; } if (!APP_SHELL.includes(url.pathname)) return; event.respondWith(caches.open(CACHE_NAME).then((cache) => cache.match(event.request, { ignoreVary: true })).then((cached) => cached ?? fetch(event.request))); });\n`,
);
