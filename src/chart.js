// Shared canvas, axis, color and formatting helpers.
import { tOf } from "./sampling.js";

export function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function isDark() {
  return cssVar("--is-dark") === "1";
}

export const encColor = (enc) => cssVar(`--enc-${enc.reference ? "reference" : enc.id}`);

/** Creates a HiDPI canvas of CSS size w×h and returns its 2D context. */
export function makeCanvas(w, h, className = "") {
  const canvas = document.createElement("canvas");
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  if (className) canvas.className = className;
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  return { canvas, ctx };
}

// Blue sequential ramp (light → dark), see the dataviz palette reference.
const BLUE = ["#cce3fd", "#b6d5f8", "#9dc8f7", "#84b9f3", "#6aabf1", "#519ced", "#338ced", "#257de0", "#2370cd", "#1b64be", "#1757ac", "#0f4a96", "#0e3d7e"];
const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.substr(i, 2), 16));

/** Continuous sequential color for f in [0, 1]; small values recede toward the surface. */
export function seqColor(f) {
  f = Math.min(1, Math.max(0, f));
  const ramp = isDark() ? [...BLUE].reverse() : BLUE;
  const p = f * (ramp.length - 1);
  const i = Math.min(ramp.length - 2, Math.floor(p));
  const a = hexRgb(ramp[i]);
  const b = hexRgb(ramp[i + 1]);
  const u = p - i;
  return a.map((c, k) => Math.round(c + (b[k] - c) * u));
}

/** Ordinal color for an encoded length; returns [fill, text color]. */
export function lengthColor(L) {
  // Light: steps 250…700, dark: steps 600…100 (both clear 2:1 against the surface).
  const light = BLUE.slice(3);
  const dark = BLUE.slice(0, 11).reverse();
  const ramp = isDark() ? dark : light;
  const idx = Math.min(ramp.length - 1, Math.round(((Math.min(L, 10) - 1) / 9) * (ramp.length - 1)));
  const fill = ramp[idx];
  const [r, g, b] = hexRgb(fill).map((c) => {
    c /= 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return [fill, lum > 0.2 ? "#111111" : "#ffffff"];
}

/** Diagonal hatch pattern for "invalid / not encodable". */
export function hatch(ctx) {
  const { canvas: c, ctx: p } = makeCanvas(6, 6);
  p.strokeStyle = cssVar("--hatch");
  p.lineWidth = 1;
  p.beginPath();
  p.moveTo(0, 6);
  p.lineTo(6, 0);
  p.stroke();
  const pattern = ctx.createPattern(c, "repeat");
  pattern.setTransform(new DOMMatrix().scale(1 / (window.devicePixelRatio || 1)));
  return pattern;
}

const SUP = "⁰¹²³⁴⁵⁶⁷⁸⁹";
export const sup = (n) => String(n).replace(/\d/g, (d) => SUP[d]);

/**
 * Ticks for an axis spanning [u0, u1] in axis units of the given scale ("log": log2(v+1), "linear": v).
 * Returns [{t, label, major}], t in axis units.
 */
export function ticks(u0, u1, maxTicks = 9, scale = "log", hex = false) {
  if (scale === "log" && u1 - u0 >= 3) {
    const span = u1 - u0;
    const step = [1, 2, 4, 8, 16, 32].find((s) => span / s <= maxTicks) ?? 64;
    const out = [];
    for (let k = Math.ceil(u0 / step) * step; k <= u1 + 1e-9; k += step) out.push({ t: k, label: k === 0 ? "0" : `2${sup(k)}`, major: k % 8 === 0 });
    return out;
  }
  // Nice linear ticks in value space.
  const log = scale === "log";
  const v0 = log ? 2 ** u0 - 1 : u0;
  const v1 = log ? 2 ** u1 - 1 : u1;
  const raw = (v1 - v0) / maxTicks;
  if (!(raw > 0) || raw < v1 * 2 ** -48) return [];
  const step = hex ? 2 ** Math.ceil(Math.log2(raw)) : [1, 2, 5, 10].map((m) => m * 10 ** Math.floor(Math.log10(raw))).find((s) => s >= raw);
  const out = [];
  for (let v = Math.ceil(v0 / step) * step; v <= v1 && out.length < 50; v += step) {
    const major = hex && v > 0 && Math.log2(v + 1) % 8 === 0;
    out.push({ t: log ? Math.log2(v + 1) : v, label: hex && v < 2 ** 48 ? `0x${v.toString(16)}` : fmtShort(v), major });
  }
  return out;
}

function fmtShort(v) {
  if (v < 1e6) return String(Math.round(v));
  return v.toExponential(2).replace("e+", "e");
}

/** Readable value: decimal for small numbers, hex plus magnitude for big ones. */
export function fmtValue(v) {
  if (v < 1_000_000_000_000n) return v.toLocaleString("en-US");
  return `0x${v.toString(16)} ≈ 2${sup(tOf(v).toFixed(2)).replace(".", "·")}`;
}

export function fmtX(x) {
  return `0x${x.toString(16)}${x < 1_000_000n ? ` (${x})` : ""}`;
}

// Drag that survives re-renders: setRange rebuilds the chart element, so listen on window instead of the element.
export function onDrag(el, onMove) {
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const start = { x: e.clientX, y: e.clientY };
    const move = (ev) => onMove(ev.clientX - start.x, ev.clientY - start.y);
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  });
}
