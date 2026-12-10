// Encoded length per value: one row per encoding, colored and labeled by byte count.
import { SCALES } from "../sampling.js";
import { cssVar, fmtValue, hatch, lengthColor, makeCanvas, onDrag, ticks } from "../chart.js";
import { maxValueOf, toHex } from "../encodings.js";

const ROW_H = 28;
const LABEL_W = 132;
const M = { top: 10, right: 12, bottom: 44 };

function lengthAt(enc, v, decoder) {
  if (v > maxValueOf(enc, decoder)) return -1;
  const b = enc.encode(v, decoder);
  return b === null ? 0 : b.length;
}

/** Per pixel column: encoded length at the column's first value (0 = not encodable, -1 = out of range). */
function computeRow(enc, S, x0, x1, w, decoder) {
  const out = new Int8Array(w);
  let hi = S.ceil(x0);
  for (let c = 0; c < w; c++) {
    const lo = hi;
    hi = S.ceil(x0 + ((c + 1) / w) * (x1 - x0));
    if (hi <= lo) {
      out[c] = c > 0 ? out[c - 1] : lengthAt(enc, lo, decoder);
      continue;
    }
    const L = lengthAt(enc, lo, decoder);
    // Gaps (e.g. UTF-16 surrogates) can sit inside a column; probe its middle and end too.
    const mid = lengthAt(enc, lo + (hi - lo) / 2n, decoder);
    const end = lengthAt(enc, hi - 1n, decoder);
    out[c] = mid === 0 || end === 0 ? 0 : Math.max(L, end);
  }
  return out;
}

export function render(root, state, app) {
  const encs = state.encodings;
  const width = root.clientWidth;
  const height = M.top + encs.length * ROW_H + M.bottom;
  const plot = { x: LABEL_W, y: M.top, w: width - LABEL_W - M.right, h: encs.length * ROW_H };
  const fig = document.createElement("figure");
  fig.className = "panel";
  const base = makeCanvas(width, height);
  const over = makeCanvas(width, height, "overlay");
  fig.append(base.canvas, over.canvas);
  root.append(fig);
  const ctx = base.ctx;
  const { y0: x0, y1: x1 } = state.range; // the value axis is the function plot's y axis
  const pattern = hatch(ctx);
  const S = SCALES[state.scale];

  ctx.font = "12px system-ui, sans-serif";
  encs.forEach((enc, i) => {
    const y = plot.y + i * ROW_H;
    ctx.fillStyle = cssVar("--text-primary");
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillText(enc.name, plot.x - 8, y + ROW_H / 2);
    const row = computeRow(enc, S, x0, x1, plot.w, state.decoder);
    let start = 0;
    for (let c = 1; c <= plot.w; c++) {
      if (c < plot.w && row[c] === row[start]) continue;
      const L = row[start];
      const sx = plot.x + start;
      const sw = c - start;
      if (L > 0) {
        const [fill, ink] = lengthColor(L);
        ctx.fillStyle = fill;
        ctx.fillRect(sx, y + 2, sw, ROW_H - 4);
        if (sw >= 16) {
          ctx.fillStyle = ink;
          ctx.textAlign = "center";
          ctx.font = "600 12px system-ui, sans-serif";
          ctx.fillText(String(L), sx + sw / 2, y + ROW_H / 2);
          ctx.font = "12px system-ui, sans-serif";
        }
      } else if (L === 0) {
        ctx.fillStyle = pattern;
        ctx.fillRect(sx, y + 2, sw, ROW_H - 4);
      }
      // Surface gap between segments.
      if (c < plot.w && L > 0 && row[c] > 0) {
        ctx.fillStyle = cssVar("--surface");
        ctx.fillRect(plot.x + c - 1, y + 2, 2, ROW_H - 4);
      }
      start = c;
    }
  });

  // x axis
  ctx.font = "11px system-ui, sans-serif";
  ctx.fillStyle = cssVar("--text-secondary");
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  for (const tk of ticks(x0, x1, Math.max(3, Math.floor(plot.w / 70)), state.scale)) {
    const px = plot.x + ((tk.t - x0) / (x1 - x0)) * plot.w;
    ctx.strokeStyle = cssVar(tk.major ? "--grid-major" : "--grid");
    ctx.beginPath();
    ctx.moveTo(Math.round(px) + 0.5, plot.y + plot.h);
    ctx.lineTo(Math.round(px) + 0.5, plot.y + plot.h + 5);
    ctx.stroke();
    const half = ctx.measureText(tk.label).width / 2;
    ctx.fillText(tk.label, Math.min(px, width - half - 1), plot.y + plot.h + 7);
  }
  ctx.textAlign = "right";
  ctx.fillText(state.scale === "log" ? "value (+1, log₂)" : "value", plot.x + plot.w, plot.y + plot.h + 26);

  // Interaction
  const o = over.ctx;
  const toT = (px) => x0 + ((px - plot.x) / plot.w) * (x1 - x0);
  const fromT = (t) => plot.x + ((t - x0) / (x1 - x0)) * plot.w;
  const marker = (t, color, dash) => {
    const px = Math.round(fromT(t)) + 0.5;
    o.strokeStyle = color;
    o.lineWidth = 1;
    o.setLineDash(dash);
    o.beginPath();
    o.moveTo(px, plot.y);
    o.lineTo(px, plot.y + plot.h);
    o.stroke();
    o.setLineDash([]);
  };
  const clear = () => {
    o.clearRect(0, 0, over.canvas.width, over.canvas.height);
    if (state.inspect !== null) marker(S.fwd(state.inspect), cssVar("--text-primary"), [2, 3]);
  };
  clear();
  const r0 = { ...state.range };
  onDrag(fig, (px) => {
    const d = (px / plot.w) * (r0.y1 - r0.y0);
    app.setRange({ ...r0, y0: r0.y0 - d, y1: r0.y1 - d });
  });
  fig.addEventListener("pointermove", (e) => {
    if (e.buttons) return;
    clear();
    if (e.offsetX < plot.x || e.offsetX > plot.x + plot.w || e.offsetY > plot.y + plot.h) return app.tooltip(null);
    const v = S.floor(toT(e.offsetX));
    marker(S.fwd(v), cssVar("--text-secondary"), []);
    const rows = encs.map((enc) => {
      const max = maxValueOf(enc, state.decoder);
      const b = v > max ? null : enc.encode(v, state.decoder);
      return { enc, items: [{ bytes: b ? toHex(b) : v > max ? "out of range" : "not encodable", value: b ? `${b.length} B` : null, plain: true }] };
    });
    app.tooltip({ x: e.clientX, y: e.clientY, title: `value = ${fmtValue(v)} (click to inspect)`, rows });
  });
  fig.addEventListener("pointerleave", () => {
    clear();
    app.tooltip(null);
  });
  // A click (press and release without dragging) puts the value at the pointer into the inspector.
  let down = null;
  fig.addEventListener("pointerdown", (e) => (down = { x: e.clientX, y: e.clientY }));
  fig.addEventListener("click", (e) => {
    const inPlot = e.offsetX >= plot.x && e.offsetX <= plot.x + plot.w && e.offsetY <= plot.y + plot.h;
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 3 && inPlot) app.inspect(S.floor(toT(e.offsetX)));
  });
  fig.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const f = Math.exp((e.deltaY || e.deltaX) * 0.002);
      const t = toT(e.offsetX);
      const r = state.range;
      app.setRange({ ...r, y0: t + (r.y0 - t) * f, y1: t + (r.y1 - t) * f });
    },
    { passive: false },
  );
  fig.addEventListener("dblclick", () => app.setRange(null));
}
