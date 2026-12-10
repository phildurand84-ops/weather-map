"""Turn the GFS weather-model files into map-ready data.

For every 6-hour frame this finds:
  - high and low pressure centres (H and L)
  - estimated fronts, from where 850 hPa temperature changes fastest
    (the "thermal front parameter" method), labelled cold, warm or stationary
    by which way the wind pushes the air across them
and packs the pressure and temperature grids so the web page can draw
isobars and colour shading.
"""
import base64, glob, json, os, sys
from datetime import datetime, timedelta, timezone
import numpy as np
import eccodes
from skimage.measure import find_contours

GRIB = os.environ.get("GRIB_DIR", os.path.join(os.path.dirname(__file__), "grib"))
OUT = sys.argv[1] if len(sys.argv) > 1 else "data.json"
R = 6371e3


def read(path):
    d = {}
    with open(path, "rb") as f:
        while True:
            g = eccodes.codes_grib_new_from_file(f)
            if g is None:
                break
            name = eccodes.codes_get(g, "shortName")
            ni, nj = eccodes.codes_get(g, "Ni"), eccodes.codes_get(g, "Nj")
            vals = eccodes.codes_get_values(g).reshape(nj, ni)
            lat0 = eccodes.codes_get(g, "latitudeOfFirstGridPointInDegrees")
            lat1 = eccodes.codes_get(g, "latitudeOfLastGridPointInDegrees")
            lon0 = eccodes.codes_get(g, "longitudeOfFirstGridPointInDegrees")
            date = str(eccodes.codes_get(g, "validityDate"))
            hhmm = eccodes.codes_get(g, "validityTime")
            eccodes.codes_release(g)
            if lat0 > lat1:  # store south -> north
                vals = vals[::-1]
                lat0, lat1 = lat1, lat0
            d[name] = vals
            d["grid"] = (lat0, lat1, lon0, ni, nj)
            d["valid"] = datetime.strptime(date, "%Y%m%d").replace(tzinfo=timezone.utc) + timedelta(hours=hhmm // 100)
    return d


def gauss(a, sigma):
    r = int(3 * sigma)
    k = np.exp(-np.arange(-r, r + 1) ** 2 / (2 * sigma ** 2))
    k /= k.sum()
    p = np.pad(a, r, mode="edge")
    p = np.apply_along_axis(lambda m: np.convolve(m, k, "valid"), 1, p)
    p = np.apply_along_axis(lambda m: np.convolve(m, k, "valid"), 0, p)
    return p


def grad(a, lat):
    dy = R * np.deg2rad(1.0)
    dx = dy * np.cos(np.deg2rad(lat))[:, None]
    gy, gx = np.gradient(a)
    return gx / dx, gy / dy


def centres(p, lats, lons):
    ps = gauss(p, 1.5)
    out = []
    w = 7
    nj, ni = ps.shape
    for j in range(3, nj - 3):
        for i in range(3, ni - 3):
            win = ps[max(0, j - w):j + w + 1, max(0, i - w):i + w + 1]
            v = ps[j, i]
            if HIGH[j, i]:
                continue
            for kind, test in (("H", v >= win.max()), ("L", v <= win.min())):
                if not test:
                    continue
                ring = np.mean(np.concatenate([win[0], win[-1], win[:, 0], win[:, -1]]))
                if (kind == "H" and v - ring > 2) or (kind == "L" and ring - v > 2):
                    out.append({"k": kind, "lon": round(float(lons[i]), 1), "lat": round(float(lats[j]), 1),
                                "p": int(round(float(p[j, i])))})
    return out


def fronts(t, u, v, lats, lons):
    ts = gauss(t, 2.0)
    gx, gy = grad(ts, lats)
    G = np.hypot(gx, gy) + 1e-12
    sx, sy = gx / G, gy / G                      # unit vector pointing to warmer air
    Gx, Gy = grad(G, lats)
    tfp = -(Gx * sx + Gy * sy)
    tx, ty = grad(tfp, lats)
    Gk = G * 1e5                                  # K per 100 km
    ok = (Gk > 1.4) & ((tx * sx + ty * sy) > 0) & ~HIGH   # strong gradient, front side of the zone, not over mountains
    lines = []
    for c in find_contours(tfp, 0.0):
        jj = np.clip(np.round(c[:, 0]).astype(int), 0, t.shape[0] - 1)
        ii = np.clip(np.round(c[:, 1]).astype(int), 0, t.shape[1] - 1)
        good = ok[jj, ii]
        # split into runs where the front condition holds
        start = None
        for n in range(len(c) + 1):
            g = n < len(c) and good[n]
            if g and start is None:
                start = n
            elif not g and start is not None:
                if n - start >= 8:
                    lines.append((c[start:n], jj[start:n], ii[start:n]))
                start = None
    out = []
    for c, jj, ii in lines:
        lat = lats[0] + c[:, 0]
        lon = lons[0] + c[:, 1]
        push = u[jj, ii] * sx[jj, ii] + v[jj, ii] * sy[jj, ii]   # m/s of wind toward warm air
        push = np.convolve(push, np.ones(5) / 5, "same")
        cls = np.where(push > 2.5, 1, np.where(push < -2.5, -1, 0))  # 1 cold, -1 warm, 0 stationary
        # break into pieces of one type, minimum length, absorbing tiny pieces
        n0 = 0
        for n in range(1, len(cls) + 1):
            if n == len(cls) or cls[n] != cls[n0]:
                if n - n0 >= 4:
                    seg = slice(n0, min(n + 1, len(cls)))
                    k = int(cls[n0])
                    # which side of the line the symbols go on (toward where the front moves)
                    dx, dy = lon[seg][-1] - lon[seg][0], lat[seg][-1] - lat[seg][0]
                    mvx, mvy = np.mean(sx[jj[seg], ii[seg]]), np.mean(sy[jj[seg], ii[seg]])
                    if k == -1:
                        mvx, mvy = -mvx, -mvy
                    side = 1 if (-dy * mvx + dx * mvy) > 0 else -1
                    pts = [[round(float(a), 2), round(float(b), 2)] for a, b in zip(lon[seg], lat[seg])]
                    out.append({"k": {1: "cold", -1: "warm", 0: "stat"}[k], "side": side, "pts": pts})
                n0 = n
    return out


def pack(a, lo, scale):
    b = np.clip(np.round((a - lo) * scale), 0, 255).astype(np.uint8)
    return base64.b64encode(b.tobytes()).decode()


def load_orog():
    with open(os.path.join(GRIB, "orog.grb"), "rb") as f:
        g = eccodes.codes_grib_new_from_file(f)
        ni, nj = eccodes.codes_get(g, "Ni"), eccodes.codes_get(g, "Nj")
        h = eccodes.codes_get_values(g).reshape(nj, ni)
        if eccodes.codes_get(g, "latitudeOfFirstGridPointInDegrees") > eccodes.codes_get(g, "latitudeOfLastGridPointInDegrees"):
            h = h[::-1]
    # 850 hPa sits about 1.5 km up, so over high ground it is underground and meaningless
    return gauss(h, 1.0) > 1100


HIGH = None


def main():
    global HIGH
    HIGH = load_orog()
    files = sorted(glob.glob(os.path.join(GRIB, "a_*.grb"))) + sorted(glob.glob(os.path.join(GRIB, "f_*.grb")))
    frames = []
    run = None
    for path in files:
        d = read(path)
        lat0, lat1, lon0, ni, nj = d["grid"]
        lats = np.linspace(lat0, lat1, nj)
        lons = np.linspace(lon0, lon0 + ni - 1, ni) - 360
        p = d["prmsl"] / 100.0
        t = d["t"] - 273.15
        kind = "analysis" if os.path.basename(path).startswith("a_") else "forecast"
        if kind == "forecast":
            run = os.path.basename(path)[2:12]
        frames.append({
            "time": d["valid"].strftime("%Y-%m-%dT%H:%MZ"),
            "kind": kind,
            "p": pack(gauss(p, 1.0), 950, 2),
            "t": pack(t, -50, 3),
            "centres": centres(p, lats, lons),
            "fronts": fronts(t, d["u"], d["v"], lats, lons),
        })
        print(frames[-1]["time"], kind, len(frames[-1]["centres"]), "centres", len(frames[-1]["fronts"]), "fronts")
    meta = {"lat0": lat0, "lon0": lon0 - 360, "ni": ni, "nj": nj, "step": 1.0,
            "pEnc": [950, 2], "tEnc": [-50, 3], "run": run,
            "source": "NOAA GFS weather model",
            "updated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
    with open(OUT, "w") as f:
        json.dump({"meta": meta, "frames": frames}, f, separators=(",", ":"))


main()
