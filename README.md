# Weather map

An interactive map of highs, lows and fronts over North America that you can scrub backward and forward in time.

## Run it

The easy way: double-click `start-map.bat`. It starts the server and opens the globe in your browser. Close the black window to stop it.

Or by hand:


1. Install Node.js (the LTS version) from nodejs.org.
2. Open PowerShell in this folder and run `npm install` once. It downloads the libraries listed in package.json into a `node_modules` folder.
3. Run `npm run dev` and open http://localhost:5173 in your browser.
4. Stop it with Ctrl+C.

The first start downloads weather data, which takes about 3 minutes. After that the server keeps a copy in `data/` and refreshes it every 6 hours.

## Online version

The map is also published at https://phildurand84-ops.github.io/weather-map/ (globe: `globe.html`).
GitHub builds it automatically with `.github/workflows/publish.yml`: every 6 hours it downloads
NOAA's GFS weather model (`pipeline/fetch_gfs.py`), finds the highs, lows and fronts
(`pipeline/process.py`), and publishes the pages (`scripts/build-site.mjs`).
To update it by hand, open the repo's Actions tab, pick "Update weather map", and click "Run workflow".

## What's where

- `server.js`: the little web server. It sends the page to your browser and keeps the weather data fresh.
- `lib/weather.js`: downloads model data from Open-Meteo (free, no key).
- `lib/analyze.js`: finds the highs, lows and fronts.
- `public/index.html`: the map page itself.
