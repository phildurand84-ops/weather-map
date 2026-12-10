// The weather map's little web server.
// It does two jobs:
//   1. hands the map page (and its libraries) to your browser
//   2. downloads fresh weather data when it starts and every 6 hours after,
//      (it takes about 3 minutes, because the free service limits how fast we ask)
//      and saves a copy in data/latest.json so a restart is instant
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildData } from "./lib/weather.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 5173;
const REFRESH_HOURS = 6;
const SAVED = path.join(here, "data", "latest.json");

// Files the browser may ask for, and where they really live on disk.
const FILES = {
  "/": "public/index.html",
  "/index.html": "public/index.html",
  "/globe.html": "public/globe.html",
  "/d3.min.js": "node_modules/d3/dist/d3.min.js",
  "/topojson-client.min.js": "node_modules/topojson-client/dist/topojson-client.min.js",
  "/countries.json": "node_modules/world-atlas/countries-50m.json",
};
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".css": "text/css",
  ".jpg": "image/jpeg", ".png": "image/png", ".xml": "application/xml", ".wasm": "application/wasm", ".glb": "model/gltf-binary" };
// Everything CesiumJS needs (its code, workers, images) lives in this folder after npm install.
const CESIUM_DIR = path.join(here, "node_modules", "cesium", "Build", "Cesium");

let latest = null;

async function refresh() {
  console.log(`Fetching fresh weather data (${new Date().toLocaleString()})...`);
  try {
    latest = JSON.stringify(await buildData());
    await fs.mkdir(path.dirname(SAVED), { recursive: true });
    await fs.writeFile(SAVED, latest);
    console.log("Weather data is up to date.");
  } catch (err) {
    console.error("Could not refresh the weather data:", err.message);
  }
}

const server = http.createServer(async (req, res) => {
  const url = req.url.split("?")[0];
  if (url === "/data.json") {
    if (!latest) { res.writeHead(503, { "Content-Type": "text/plain" }); return res.end("Still downloading weather data, try again in a minute."); }
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    return res.end(latest);
  }
  let file = FILES[url];
  if (url.startsWith("/cesium/")) {
    const full = path.normalize(path.join(CESIUM_DIR, decodeURIComponent(url.slice(8))));
    if (full.startsWith(CESIUM_DIR)) file = path.relative(here, full);
  }
  if (!file) { res.writeHead(404); return res.end("Not found"); }
  try {
    const body = await fs.readFile(path.join(here, file));
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(500); res.end("Missing file: " + file + " (did you run npm install?)");
  }
});

server.listen(PORT, async () => {
  console.log(`\nWeather map running at http://localhost:${PORT}\nPress Ctrl+C in this window to stop it.\n`);
  // Reuse saved data if it's fresh, so restarting the server doesn't re-download everything.
  let ageHours = Infinity;
  try {
    latest = await fs.readFile(SAVED, "utf8");
    ageHours = (Date.now() - Date.parse(JSON.parse(latest).meta.updated)) / 3600e3;
    console.log(`Loaded saved weather data from ${ageHours.toFixed(1)} hours ago.`);
  } catch {}
  let firstWait = REFRESH_HOURS;
  if (ageHours >= REFRESH_HOURS) await refresh();
  else { firstWait = REFRESH_HOURS - ageHours; console.log(`Next refresh in ${firstWait.toFixed(1)} hours.`); }
  setTimeout(() => { refresh(); setInterval(refresh, REFRESH_HOURS * 3600e3); }, firstWait * 3600e3);
});
