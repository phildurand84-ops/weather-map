// Finds highs, lows and fronts in a grid of weather data.
// A "grid" is a flat list of numbers, one per map point, row by row from south to north.
import { contours } from "d3";

const R = 6371e3; // Earth's radius in metres

// Blur a grid a little so small wiggles don't count as weather systems.
export function smooth(a, ni, nj, sigma) {
  const r = Math.max(1, Math.ceil(3 * sigma));
  const k = [];
  for (let i = -r; i <= r; i++) k.push(Math.exp(-(i * i) / (2 * sigma * sigma)));
  const sum = k.reduce((s, v) => s + v, 0);
  const pass = (src, horizontal) => {
    const out = new Float64Array(src.length);
    for (let j = 0; j < nj; j++) for (let i = 0; i < ni; i++) {
      let acc = 0;
      for (let d = -r; d <= r; d++) {
        const ii = horizontal ? Math.min(ni - 1, Math.max(0, i + d)) : i;
        const jj = horizontal ? j : Math.min(nj - 1, Math.max(0, j + d));
        acc += src[jj * ni + ii] * k[d + r];
      }
      out[j * ni + i] = acc / sum;
    }
    return out;
  };
  return pass(pass(a, true), false);
}

// How fast a value changes going east (gx) and north (gy), per metre.
function gradient(a, g) {
  const { ni, nj, lat0, step } = g;
  const gx = new Float64Array(a.length), gy = new Float64Array(a.length);
  const dy = R * (step * Math.PI / 180);
  for (let j = 0; j < nj; j++) {
    const dx = dy * Math.cos((lat0 + j * step) * Math.PI / 180);
    for (let i = 0; i < ni; i++) {
      const at = (ii, jj) => a[jj * ni + ii];
      const i0 = Math.max(0, i - 1), i1 = Math.min(ni - 1, i + 1);
      const j0 = Math.max(0, j - 1), j1 = Math.min(nj - 1, j + 1);
      gx[j * ni + i] = (at(i1, j) - at(i0, j)) / ((i1 - i0) * dx);
      gy[j * ni + i] = (at(i, j1) - at(i, j0)) / ((j1 - j0) * dy);
    }
  }
  return [gx, gy];
}

// Highs and lows: points that are the highest or lowest in their neighbourhood.
export function findCentres(p, g, high) {
  const { ni, nj, lon0, lat0, step } = g;
  const ps = smooth(p, ni, nj, 0.6);
  const w = 3, out = [];
  for (let j = 2; j < nj - 2; j++) for (let i = 2; i < ni - 2; i++) {
    const idx = j * ni + i;
    if (high[idx]) continue;
    const v = ps[idx];
    let mx = -Infinity, mn = Infinity, ring = 0, nring = 0;
    for (let jj = Math.max(0, j - w); jj <= Math.min(nj - 1, j + w); jj++)
      for (let ii = Math.max(0, i - w); ii <= Math.min(ni - 1, i + w); ii++) {
        const q = ps[jj * ni + ii];
        mx = Math.max(mx, q); mn = Math.min(mn, q);
        if (Math.abs(jj - j) === w || Math.abs(ii - i) === w) { ring += q; nring++; }
      }
    ring /= nring;
    const kind = v >= mx && v - ring > 2 ? "H" : v <= mn && ring - v > 2 ? "L" : null;
    if (kind) out.push({ k: kind, lon: lon0 + i * step, lat: lat0 + j * step, p: Math.round(p[idx]) });
  }
  return out;
}

// Fronts: lines where the temperature 1.5 km up changes fastest ("thermal front parameter"),
// typed cold, warm or stationary by which way the wind pushes air across them.
export function findFronts(t, u, v, g, high) {
  const { ni, nj, lon0, lat0, step } = g;
  const ts = smooth(t, ni, nj, 0.9);
  const [gx, gy] = gradient(ts, g);
  const G = gx.map((x, i) => Math.hypot(x, gy[i]) + 1e-12);
  const sx = gx.map((x, i) => x / G[i]), sy = gy.map((y, i) => y / G[i]); // points toward warm air
  const [Gx, Gy] = gradient(G, g);
  const tfp = Gx.map((x, i) => -(x * sx[i] + Gy[i] * sy[i]));
  const [tx, ty] = gradient(tfp, g);
  const ok = G.map((val, i) => val * 1e5 > 1.4 && tx[i] * sx[i] + ty[i] * sy[i] > 0 && !high[i] ? 1 : 0);

  // Trace the zero line of the front parameter, then keep only the stretches that pass the tests.
  const pieces = [];
  for (const c of contours().size([ni, nj]).thresholds([0])(Array.from(tfp))) {
    for (const poly of c.coordinates) for (const ring of poly) {
      let run = [];
      const flush = () => { if (run.length >= 4) pieces.push(run); run = []; };
      for (const [x, y] of ring) {
        const fi = x - 0.5, fj = y - 0.5; // d3 puts points on cell corners
        const i = Math.round(fi), j = Math.round(fj);
        const inside = fi > 1 && fj > 1 && fi < ni - 2 && fj < nj - 2;
        if (inside && ok[j * ni + i]) run.push([fi, fj, j * ni + i]); else flush();
      }
      flush();
    }
  }

  const out = [];
  for (const run of pieces) {
    const push = run.map(([, , idx]) => u[idx] * sx[idx] + v[idx] * sy[idx]); // m/s toward warm air
    const sm = push.map((_, n) => { let s = 0, c = 0; for (let d = -2; d <= 2; d++) if (push[n + d] !== undefined) { s += push[n + d]; c++; } return s / c; });
    const cls = sm.map(s => (s > 2.5 ? "cold" : s < -2.5 ? "warm" : "stat"));
    let n0 = 0;
    for (let n = 1; n <= cls.length; n++) {
      if (n === cls.length || cls[n] !== cls[n0]) {
        if (n - n0 >= 3) {
          const seg = run.slice(n0, Math.min(n + 1, run.length));
          const k = cls[n0];
          const dx = seg.at(-1)[0] - seg[0][0], dy = seg.at(-1)[1] - seg[0][1];
          let mx = 0, my = 0;
          for (const [, , idx] of seg) { mx += sx[idx]; my += sy[idx]; }
          if (k === "warm") { mx = -mx; my = -my; }
          const side = -dy * mx + dx * my > 0 ? 1 : -1;
          out.push({ k, side, pts: seg.map(([fi, fj]) => [+(lon0 + fi * step).toFixed(2), +(lat0 + fj * step).toFixed(2)]) });
        }
        n0 = n;
      }
    }
  }
  return out;
}

// Mark grid points on high ground, where the 1.5 km level is underground and meaningless.
export function highGround(elev, g) {
  const sm = smooth(elev, g.ni, g.nj, 0.5);
  return Array.from(sm, e => e > 1100);
}

// Pack numbers into one byte each (base64 text) so the browser download stays small.
export function pack(a, lo, scale) {
  const b = Buffer.alloc(a.length);
  for (let i = 0; i < a.length; i++) b[i] = Math.max(0, Math.min(255, Math.round((a[i] - lo) * scale)));
  return b.toString("base64");
}
