// Function plot: x = byte sequence, y = decoded value.
import { candidates, maxX, sampleRange, SCALES, xOfBytes } from "../sampling.js";
import { cssVar, encColor, fmtValue, fmtX, makeCanvas, onDrag, ticks } from "../chart.js";
import { maxValueOf, toHex } from "../encodings.js";

const SAMPLES_PER_COLUMN = 48;
const SAMPLES_PER_ROW = 32;
const M = { left: 62, right: 14, top: 26, bottom: 30 };
const STRIP_H = 5;
const MAX_LISTED = 6;

function compute(encs, state, w, h) {
  const { x0, x1, y0, y1 } = state.range;
  const S = SCALES[state.scale];
  const results = encs.map((enc) => ({ enc, points: new Uint8Array(w * h), valid: new Float32Array(w).fill(NaN), maxX: maxX(enc, state.x) }));
  const rowOf = (y) => {
    const py = Math.floor(h - ((S.fwd(y) - y0) / (y1 - y0)) * h);
    return py === h ? h - 1 : py;
  };
  const colOf = (x) => Math.floor(((S.fwd(x) - x0) / (x1 - x0)) * w);

  // Sample along x: pick byte sequences per pixel column, decode them.
  let hi = S.ceil(x0);
  for (let c = 0; c < w; c++) {
    const lo = hi;
    hi = S.ceil(x0 + ((c + 1) / w) * (x1 - x0));
    if (hi <= lo) continue;
    results.forEach((r, i) => {
      if (lo > r.maxX) return;
      const end = hi > r.maxX ? r.maxX + 1n : hi;
      let nValid = 0;
      const n = sampleRange(lo, end, SAMPLES_PER_COLUMN, c * 7919 + i * 104729, (x) => {
        let any = false;
        for (const b of candidates(r.enc, x, state.x)) {
          const y = r.enc.decode(b, state.decoder);
          if (y === null) continue;
          any = true;
          const py = rowOf(y);
          if (py >= 0 && py < h) r.points[py * w + c] = 1;
        }
        if (any) nValid++;
      });
      r.valid[c] = nValid / n;
    });
  }

  // Valid sequences are often a tiny share of each x range, so also sample along y:
  // pick values per pixel row and plot every sequence that decodes to them.
  hi = S.ceil(y0);
  for (let row = 0; row < h; row++) {
    const lo = hi;
    hi = S.ceil(y0 + ((row + 1) / h) * (y1 - y0));
    if (hi <= lo) continue;
    results.forEach((r, i) => {
      if (lo > maxValueOf(r.enc, state.decoder)) return;
      const end = hi > maxValueOf(r.enc, state.decoder) ? maxValueOf(r.enc, state.decoder) + 1n : hi;
      sampleRange(lo, end, SAMPLES_PER_ROW, row * 15485863 + i * 32452843, (v) => {
        const py = rowOf(v);
        if (py < 0 || py >= h) return;
        for (const b of r.enc.variants(v, state.decoder)) {
          const c = colOf(xOfBytes(b, state.x, r.enc));
          if (c >= 0 && c < w) r.points[py * w + c] = 1;
        }
      });
    });
  }
  return results;
}

function drawAxes(ctx, plot, state, xLabel, yLabel) {
  const { x0, x1, y0, y1 } = state.range;
  ctx.font = "11px system-ui, sans-serif";
  ctx.lineWidth = 1;
  const grid = cssVar("--grid");
  const gridMajor = cssVar("--grid-major");
  const text2 = cssVar("--text-secondary");
  ctx.fillStyle = text2;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  for (const tk of ticks(x0, x1, Math.max(2, Math.floor(plot.w / (state.scale === "log" ? 45 : 70))), state.scale, true)) {
    const px = plot.x + ((tk.t - x0) / (x1 - x0)) * plot.w;
    ctx.strokeStyle = tk.major ? gridMajor : grid;
    ctx.beginPath();
    ctx.moveTo(Math.round(px) + 0.5, plot.y);
    ctx.lineTo(Math.round(px) + 0.5, plot.y + plot.h);
    ctx.stroke();
    // Keep edge labels inside the canvas.
    const half = ctx.measureText(tk.label).width / 2;
    const lx = Math.min(Math.max(px, half + 2), plot.x + plot.w + M.right - half - 1);
    ctx.fillText(tk.label, lx, plot.y + plot.h + plot.stripH + 4);
  }
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (const tk of ticks(y0, y1, Math.max(3, Math.floor(plot.h / 30)), state.scale)) {
    const py = plot.y + plot.h - ((tk.t - y0) / (y1 - y0)) * plot.h;
    ctx.strokeStyle = tk.major ? gridMajor : grid;
    ctx.beginPath();
    ctx.moveTo(plot.x, Math.round(py) + 0.5);
    ctx.lineTo(plot.x + plot.w, Math.round(py) + 0.5);
    ctx.stroke();
    ctx.fillText(tk.label, plot.x - 5, py);
  }
  // y = x reference (same scale on both axes, so a straight line in axis units).
  ctx.save();
  ctx.beginPath();
  ctx.rect(plot.x, plot.y, plot.w, plot.h);
  ctx.clip();
  ctx.strokeStyle = text2;
  ctx.setLineDash([4, 4]);
  const a = Math.min(x0, y0);
  const b = Math.max(x1, y1);
  const P = (t, u) => [plot.x + ((t - x0) / (x1 - x0)) * plot.w, plot.y + plot.h - ((u - y0) / (y1 - y0)) * plot.h];
  ctx.beginPath();
  ctx.moveTo(...P(a, a));
  ctx.lineTo(...P(b, b));
  ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = cssVar("--axis");
  ctx.strokeRect(plot.x + 0.5, plot.y + 0.5, plot.w - 1, plot.h - 1);
  ctx.fillStyle = text2;
  ctx.textAlign = "right";
  ctx.textBaseline = "bottom";
  ctx.fillText(xLabel, plot.x + plot.w, plot.y + plot.h + plot.stripH + 30);
  ctx.save();
  ctx.translate(4, plot.y + plot.h / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillText(yLabel, 0, 0);
  ctx.restore();
}

/** One canvas panel showing one or more encodings. */
function panel(encs, state, w, h, title, app) {
  const el = document.createElement("figure");
  el.className = "panel";
  el.setAttribute("aria-label", `${title}: function plot`);
  const stripH = encs.length * (STRIP_H + 1) + 2;
  const plot = { x: M.left, y: M.top, w: Math.max(10, Math.floor(w - M.left - M.right)), h: Math.max(10, Math.floor(h - M.top - M.bottom - stripH - 14)), stripH };
  const base = makeCanvas(w, h);
  const over = makeCanvas(w, h, "overlay");
  el.append(base.canvas, over.canvas);
  const ctx = base.ctx;
  ctx.fillStyle = cssVar("--text-primary");
  ctx.font = "600 13px system-ui, sans-serif";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(title, M.left, 16);
  const unit = state.scale === "log" ? " (+1, log₂)" : "";
  const order = state.xOrder === "native" ? "native byte order" : "written byte order";
  const xLabel = {
    be: `x: bytes as integer, ${order}${unit}`,
    shortlex: `x: shortlex index, ${order}${unit}`,
  }[state.xMode];
  drawAxes(ctx, plot, state, xLabel, `y: decoded value${unit}`);

  const results = compute(encs, state, plot.w, plot.h);
  // Draw the first-listed encoding last, so it stays on top in the overlay.
  [...results].reverse().forEach((r) => {
    ctx.fillStyle = encColor(r.enc);
    for (let py = 0; py < plot.h; py++) {
      const row = py * plot.w;
      for (let c = 0; c < plot.w; c++) if (r.points[row + c]) ctx.fillRect(plot.x + c - 0.5, plot.y + py - 0.5, 2, 2);
    }
  });
  results.forEach((r, i) => {
    // Validity strip: share of sampled sequences in each column that decode.
    const sy = plot.y + plot.h + 2 + i * (STRIP_H + 1);
    ctx.fillStyle = cssVar("--strip-bg");
    ctx.fillRect(plot.x, sy, plot.w, STRIP_H);
    ctx.fillStyle = encColor(r.enc);
    for (let c = 0; c < plot.w; c++) {
      const f = r.valid[c];
      if (Number.isNaN(f) || f === 0) continue;
      ctx.globalAlpha = 0.4 + 0.6 * Math.sqrt(f);
      ctx.fillRect(plot.x + c, sy, 1, STRIP_H);
    }
    ctx.globalAlpha = 1;
  });

  attachInteraction(el, over, plot, encs, state, app);
  return el;
}

/** The x values [lo, hi) drawn in pixel column c (at least the one x under its center). */
function columnSpan(state, S, plot, c) {
  const { x0, x1 } = state.range;
  const at = (i) => S.ceil(x0 + (i / plot.w) * (x1 - x0));
  const x = S.floor(x0 + ((c + 0.5) / plot.w) * (x1 - x0));
  const lo = at(c) > x ? x : at(c);
  const hi = at(c + 1) <= x ? x + 1n : at(c + 1);
  return [lo, hi];
}

const HOVER_X_SAMPLES = 2048;
const HOVER_Y_SAMPLES = 256;

/**
 * The x in pixel column c to show for the cursor at value uy (axis units). The encoding with a
 * decoded value closest to the cursor is the anchor and must be valid; among its x within a few
 * pixels of that closest value, the one valid for the most other encodings wins. A column can cover
 * many x and the exact x under the cursor is usually invalid for most encodings, so this searches
 * the same x and y ranges the plot samples.
 */
function findX(encs, state, S, plot, c, x, uy) {
  const { y0, y1 } = state.range;
  let [lo, hi] = columnSpan(state, S, plot, c);
  if (x < lo) lo = x;
  if (x >= hi) hi = x + 1n;
  const seen = new Set([x]);
  const xs = [x];
  const add = (xx) => {
    if (xx < lo || xx >= hi || seen.has(xx)) return;
    seen.add(xx);
    xs.push(xx);
  };
  sampleRange(lo, hi, HOVER_X_SAMPLES, c, add);
  // Valid sequences can be a tiny share of the column: also look up values around the cursor.
  const dy = ((y1 - y0) / plot.h) * 2;
  const vLo = S.ceil(uy - dy);
  const vHi = S.ceil(uy + dy);
  for (const enc of encs) {
    if (vLo > maxValueOf(enc, state.decoder)) continue;
    sampleRange(vLo, vHi > maxValueOf(enc, state.decoder) ? maxValueOf(enc, state.decoder) + 1n : vHi, HOVER_Y_SAMPLES, c, (v) => {
      for (const b of enc.variants(v, state.decoder)) add(xOfBytes(b, state.x, enc));
    });
  }
  // dist[i][j]: distance in axis units from the cursor to the nearest value encs[j] decodes to at xs[i].
  const dist = xs.map((xx) =>
    encs.map((enc) => {
      let d = Infinity;
      for (const b of candidates(enc, xx, state.x)) {
        const y = enc.decode(b, state.decoder);
        if (y !== null) d = Math.min(d, Math.abs(S.fwd(y) - uy));
      }
      return d;
    }),
  );
  let anchor = -1;
  let dMin = Infinity;
  dist.forEach((row) => row.forEach((d, j) => d < dMin && ([anchor, dMin] = [j, d])));
  if (anchor < 0) return x;
  const tol = dMin + ((y1 - y0) / plot.h) * 3;
  let best = x;
  let bestN = -1;
  let bestD = Infinity;
  dist.forEach((row, i) => {
    if (!(row[anchor] <= tol)) return;
    const n = row.filter((d) => d < Infinity).length;
    // The exact x under the cursor wins ties; otherwise the anchor's value closest to the cursor does.
    if (n > bestN || (n === bestN && best !== x && row[anchor] < bestD)) [best, bestN, bestD] = [xs[i], n, row[anchor]];
  });
  return best;
}

function attachInteraction(el, over, plot, encs, state, app) {
  const { ctx } = over;
  const S = SCALES[state.scale];
  const toU = (px, py) => {
    const { x0, x1, y0, y1 } = state.range;
    return [x0 + ((px - plot.x) / plot.w) * (x1 - x0), y0 + ((plot.y + plot.h - py) / plot.h) * (y1 - y0)];
  };
  const fromU = (ux, uy) => {
    const { x0, x1, y0, y1 } = state.range;
    return [plot.x + ((ux - x0) / (x1 - x0)) * plot.w, plot.y + plot.h - ((uy - y0) / (y1 - y0)) * plot.h];
  };
  const ring = (px, py, color, filled) => {
    ctx.lineWidth = 2;
    ctx.strokeStyle = cssVar("--surface");
    ctx.beginPath();
    ctx.arc(px, py, filled ? 4 : 6, 0, 2 * Math.PI);
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(px, py, filled ? 4 : 4.5, 0, 2 * Math.PI);
    filled ? ctx.fill() : ctx.stroke();
  };

  const drawInspect = () => {
    if (state.inspect === null) return;
    const [, py] = fromU(0, S.fwd(state.inspect));
    ctx.save();
    ctx.beginPath();
    ctx.rect(plot.x, plot.y, plot.w, plot.h);
    ctx.clip();
    ctx.strokeStyle = cssVar("--text-primary");
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(plot.x, py);
    ctx.lineTo(plot.x + plot.w, py);
    ctx.stroke();
    ctx.setLineDash([]);
    for (const enc of encs) {
      for (const b of enc.variants(state.inspect, state.decoder)) {
        const [px] = fromU(S.fwd(xOfBytes(b, state.x, enc)), 0);
        ring(px, py, encColor(enc), false);
      }
    }
    ctx.restore();
  };
  const clear = () => {
    // The canvas size is in device pixels, so clear without the dpr scaling (which is below 1 when zoomed out).
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, over.canvas.width, over.canvas.height);
    ctx.restore();
    drawInspect();
  };
  clear();

  const r0 = { ...state.range };
  onDrag(el, (px, py) => {
    const dx = (px / plot.w) * (r0.x1 - r0.x0);
    const dy = (py / plot.h) * (r0.y1 - r0.y0);
    app.setRange({ x0: r0.x0 - dx, x1: r0.x1 - dx, y0: r0.y0 + dy, y1: r0.y1 + dy });
  });
  const maxValue = encs.reduce((m, e) => (maxValueOf(e, state.decoder) > m ? maxValueOf(e, state.decoder) : m), 0n);
  const inPlot = (e) => e.offsetX >= plot.x && e.offsetX <= plot.x + plot.w && e.offsetY >= plot.y && e.offsetY <= plot.y + plot.h;
  const valueAt = (e) => {
    const v = S.floor(toU(0, e.offsetY)[1]);
    return v > maxValue ? maxValue : v;
  };
  let last = null;
  // Default cursor: a horizontal line at the value under the pointer, with every representation of it.
  const hoverValue = (e) => {
    const value = valueAt(e);
    const py = fromU(0, S.fwd(value))[1];
    ctx.strokeStyle = cssVar("--text-secondary");
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(plot.x, Math.round(py) + 0.5);
    ctx.lineTo(plot.x + plot.w, Math.round(py) + 0.5);
    ctx.stroke();
    ctx.save();
    ctx.beginPath();
    ctx.rect(plot.x, plot.y, plot.w, plot.h);
    ctx.clip();
    const rows = encs.map((enc) => {
      const all = value > maxValueOf(enc, state.decoder) ? [] : enc.variants(value, state.decoder);
      for (const b of all) ring(fromU(S.fwd(xOfBytes(b, state.x, enc)), 0)[0], py, encColor(enc), true);
      const items = all.slice(0, MAX_LISTED).map((b) => ({ bytes: toHex(b), plain: true }));
      if (all.length > MAX_LISTED) items.push({ bytes: `… ${all.length - MAX_LISTED} more`, plain: true });
      return { enc, label: `${enc.name} (${all.length})`, items };
    });
    ctx.restore();
    app.tooltip({ x: e.clientX, y: e.clientY, title: `value = ${fmtValue(value)} (click to inspect)`, rows });
  };
  // Shift: the byte sequence under the pointer, with what it decodes to in each encoding.
  const hoverX = (e) => {
    const c = Math.min(plot.w - 1, Math.max(0, Math.floor(e.offsetX - plot.x)));
    const px = plot.x + c + 0.5;
    const uy = toU(0, e.offsetY)[1];
    const x = findX(encs, state, S, plot, c, S.floor(toU(e.offsetX, 0)[0]), uy);
    ctx.strokeStyle = cssVar("--text-secondary");
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(px) + 0.5, plot.y);
    ctx.lineTo(Math.round(px) + 0.5, plot.y + plot.h);
    ctx.stroke();
    const rows = [];
    for (const enc of encs) {
      const all = candidates(enc, x, state.x).map((b) => {
        const y = enc.decode(b, state.decoder);
        if (y !== null) ring(px, fromU(0, S.fwd(y))[1], encColor(enc), true);
        return { bytes: toHex(b), value: y === null ? null : fmtValue(y) };
      });
      // With leading zero bytes, one x stands for several lengths; list only those that decode.
      const valid = all.filter((it) => it.value !== null);
      rows.push({ enc, items: valid.length ? valid : all.slice(0, 1) });
    }
    app.tooltip({ x: e.clientX, y: e.clientY, title: `x = ${fmtX(x)}`, rows });
  };
  const hover = (e) => {
    clear();
    if (!inPlot(e)) return app.tooltip(null);
    e.shiftKey ? hoverX(e) : hoverValue(e);
  };
  el.addEventListener("pointermove", (e) => {
    if (e.buttons) return;
    last = { offsetX: e.offsetX, offsetY: e.offsetY, clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey };
    hover(last);
  });
  el.addEventListener("pointerleave", () => {
    last = null;
    clear();
    app.tooltip(null);
  });
  // Pressing or releasing Shift switches the cursor without moving the pointer. The listener goes
  // away with the panel (render() replaces it).
  const onKey = (ev) => {
    if (!el.isConnected) {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
    } else if (ev.key === "Shift" && last && last.shiftKey !== ev.shiftKey) {
      last = { ...last, shiftKey: ev.shiftKey };
      hover(last);
    }
  };
  window.addEventListener("keydown", onKey);
  window.addEventListener("keyup", onKey);
  // A click (press and release without dragging) puts the value at the pointer into the inspector.
  let down = null;
  el.addEventListener("pointerdown", (e) => (down = { x: e.clientX, y: e.clientY }));
  el.addEventListener("click", (e) => {
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 3 && inPlot(e)) app.inspect(valueAt(e));
  });
  el.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const f = Math.exp((e.deltaY || e.deltaX) * 0.002);
      const [ux, uy] = toU(e.offsetX, e.offsetY);
      const r = state.range;
      // Shift: zoom x only, Alt: zoom y only.
      const fx = e.altKey ? 1 : f;
      const fy = e.shiftKey ? 1 : f;
      app.setRange({ x0: ux + (r.x0 - ux) * fx, x1: ux + (r.x1 - ux) * fx, y0: uy + (r.y0 - uy) * fy, y1: uy + (r.y1 - uy) * fy });
    },
    { passive: false },
  );
  el.addEventListener("dblclick", () => app.setRange(null));
}

export function render(root, state, app) {
  const encs = state.encodings;
  const width = root.clientWidth;
  if (state.layout === "overlay") {
    const h = Math.round(Math.min(760, Math.max(420, width * 0.62)));
    root.append(panel(encs, state, width, h, "All selected encodings", app));
    return;
  }
  const cols = Math.max(1, Math.floor(width / 330));
  const gap = 12;
  const w = Math.floor((width - gap * (cols - 1)) / cols);
  const grid = document.createElement("div");
  grid.className = "multiples";
  grid.style.gridTemplateColumns = `repeat(${cols}, ${w}px)`;
  for (const enc of encs) grid.append(panel([enc], state, w, Math.round(w * 0.92), enc.name, app));
  root.append(grid);
}
