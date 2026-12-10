"""Download a small North America slice of NOAA's GFS weather model.

Gets the model's analysis (its best picture of the real weather) every
6 hours for the past 4 days, plus the 5-day forecast from the newest run.
Free and open data from NOAA's NOMADS server; no account or key needed.
"""
import os, sys, time, urllib.request
from datetime import datetime, timedelta, timezone

OUT = os.environ.get("GRIB_DIR", os.path.join(os.path.dirname(__file__), "grib"))
BASE = "https://nomads.ncep.noaa.gov"
AREA = "subregion=&leftlon=200&rightlon=320&toplat=75&bottomlat=12"


def url(day, cyc, fh, fields):
    return (f"{BASE}/cgi-bin/filter_gfs_1p00.pl?file=gfs.t{cyc:02d}z.pgrb2.1p00.f{fh:03d}"
            f"&{fields}&{AREA}&dir=%2Fgfs.{day:%Y%m%d}%2F{cyc:02d}%2Fatmos")


def exists(u):
    try:
        with urllib.request.urlopen(urllib.request.Request(u, method="HEAD"), timeout=30) as r:
            return r.status == 200
    except Exception:
        return False


def get(u, name):
    path = os.path.join(OUT, name)
    if os.path.exists(path) and os.path.getsize(path) > 0:
        return
    for attempt in range(4):
        try:
            with urllib.request.urlopen(u, timeout=120) as r, open(path, "wb") as f:
                f.write(r.read())
            time.sleep(0.6)  # be polite to NOAA's server
            return
        except Exception as e:
            print("  retrying", name, e)
            time.sleep(10 * (attempt + 1))
    sys.exit(f"Could not download {name}")


def main():
    os.makedirs(OUT, exist_ok=True)
    fields = "lev_mean_sea_level=on&lev_850_mb=on&var_PRMSL=on&var_TMP=on&var_UGRD=on&var_VGRD=on"
    now = datetime.now(timezone.utc)
    # newest run whose 5-day forecast is complete
    run = None
    for back in range(0, 48, 6):
        t = now - timedelta(hours=back)
        cand = t.replace(hour=t.hour // 6 * 6, minute=0, second=0, microsecond=0)
        if exists(f"{BASE}/pub/data/nccf/com/gfs/prod/gfs.{cand:%Y%m%d}/{cand:%H}/atmos/gfs.t{cand:%H}z.pgrb2.1p00.f120"):
            run = cand
            break
    if not run:
        sys.exit("No complete GFS run found")
    print("Newest complete run:", run.isoformat())
    t = run - timedelta(days=4)
    while t <= run:
        print("  analysis", t.isoformat())
        get(url(t, t.hour, 0, fields), f"a_{t:%Y%m%d%H}.grb")
        t += timedelta(hours=6)
    for fh in range(6, 121, 6):
        get(url(run, run.hour, fh, fields), f"f_{run:%Y%m%d%H}_{fh:03d}.grb")
    print("  forecast hours 6-120 done")
    get(url(run, run.hour, 0, "lev_surface=on&var_HGT=on"), "orog.grb")


main()
