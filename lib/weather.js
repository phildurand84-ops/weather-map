// Downloads weather model data from Open-Meteo (free, no account or API key)
// and turns it into map frames with highs, lows and fronts.
import { findCentres, findFronts, highGround, pack, smooth } from "./analyze.js";

// The map area: a grid of points every 2.5 degrees over North America.
export const GRID = { lon0: -160, lat0: 12.5, step: 2.5, ni: 49, nj: 26 };
const HOURS_BETWEEN_FRAMES = 3;
const PAST_DAYS = 3, FORECAST_DAYS = 5;

async function download(lats, lons) {
  const url = "https://api.open-meteo.com/v1/forecast?" + new URLSearchParams({
    latitude: lats.join(","), longitude: lons.join(","),
    hourly: "pressure_msl,temperature_850hPa,wind_speed_850hPa,wind_direction_850hPa",
    wind_speed_unit: "ms", past_days: PAST_DAYS, forecast_days: FORECAST_DAYS,
    timeformat: "unixtime", timezone: "GMT",
  });
  const res = await fetch(url);
  const body = await res.json();
  if (body.error) throw new Error("Open-Meteo said: " + body.reason);
  return Array.isArray(body) ? body : [body];
}

export async function buildData(log = console.log) {
  const { lon0, lat0, step, ni, nj } = GRID;
  const lats = [], lons = [];
  for (let j = 0; j < nj; j++) for (let i = 0; i < ni; i++) { lats.push(lat0 + j * step); lons.push(lon0 + i * step); }

  // Ask for the points in batches of 200 so each web address stays a sensible length.
  // Open-Meteo's free tier allows about 600 points a minute, so we pause between batches.
  const points = [];
  const wait = ms => new Promise(r => setTimeout(r, ms));
  for (let s = 0; s < lats.length; s += 200) {
    log(`  downloading points ${s + 1}-${Math.min(s + 200, lats.length)} of ${lats.length}`);
    for (let attempt = 1; ; attempt++) {
      try { points.push(...await download(lats.slice(s, s + 200), lons.slice(s, s + 200))); break; }
      catch (err) {
        if (attempt >= 3 || !/minutely/i.test(err.message)) throw err;
        log("  Open-Meteo asked us to slow down, waiting a minute...");
        await wait(65000);
      }
    }
    if (s + 200 < lats.length) await wait(25000);
  }

  const elev = points.map(p => p.elevation ?? 0);
  const high = highGround(elev, GRID);
  const times = points[0].hourly.time;
  const now = Date.now() / 1000;
  const frames = [];
  for (let h = 0; h < times.length; h += HOURS_BETWEEN_FRAMES) {
    const val = (name, fallback) => points.map(p => p.hourly[name][h] ?? fallback);
    const p = val("pressure_msl", 1013), t = val("temperature_850hPa", 0);
    const spd = val("wind_speed_850hPa", 0), dir = val("wind_direction_850hPa", 0);
    // wind direction is where it blows FROM, so flip it to get east (u) and north (v) parts
    const u = spd.map((s, i) => -s * Math.sin(dir[i] * Math.PI / 180));
    const v = spd.map((s, i) => -s * Math.cos(dir[i] * Math.PI / 180));
    frames.push({
      time: new Date(times[h] * 1000).toISOString().slice(0, 16) + "Z",
      kind: times[h] <= now ? "analysis" : "forecast",
      p: pack(smooth(p, ni, nj, 0.4), 950, 2),
      t: pack(t, -50, 3),
      centres: findCentres(p, GRID, high),
      fronts: findFronts(t, u, v, GRID, high),
    });
  }
  return {
    meta: { ...GRID, pEnc: [950, 2], tEnc: [-50, 3], updated: new Date().toISOString(),
            source: "Open-Meteo (best available weather models)" },
    frames,
  };
}
