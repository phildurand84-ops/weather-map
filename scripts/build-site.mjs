// Puts together the public website in the "site" folder:
// the two pages, the libraries they use, and the weather data.
// Run after pipeline/process.py has written site/data.json.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const site = path.join(root, "site");
await fs.mkdir(site, { recursive: true });

const copies = [
  ["public/index.html", "index.html"],
  ["public/globe.html", "globe.html"],
  ["node_modules/d3/dist/d3.min.js", "d3.min.js"],
  ["node_modules/topojson-client/dist/topojson-client.min.js", "topojson-client.min.js"],
  ["node_modules/world-atlas/countries-50m.json", "countries.json"],
];
for (const [from, to] of copies) await fs.copyFile(path.join(root, from), path.join(site, to));
await fs.cp(path.join(root, "node_modules/cesium/Build/Cesium"), path.join(site, "cesium"), { recursive: true });
await fs.access(path.join(site, "data.json")); // fails loudly if the weather data is missing
await fs.writeFile(path.join(site, ".nojekyll"), ""); // tells GitHub Pages to serve files as-is
console.log("Website ready in", site);
