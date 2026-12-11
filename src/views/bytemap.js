// Byte maps: what each first byte announces, and which two-byte sequences are valid.
import { maxValueOf } from "../encodings.js";
import { tOf } from "../sampling.js";
import { cssVar, encColor, fmtValue, hatch, lengthColor, makeCanvas, seqColor, sup } from "../chart.js";

const CELL = 18;
const MAP_BITS = 16; // color scale of the two-byte map: values 0 … 2^16
const SNAP = 4; // px: hovering picks the nearest valid two-byte sequence this close, so thin stripes (bijou64's f8 xx) can be hit

/** Every byte sequence of the inspected value in enc (none if nothing is inspected or it is out of range). */
const inspected = (enc, state) => (state.inspect === null || state.inspect > maxValueOf(enc, state.decoder) ? [] : enc.variants(state.inspect, state.decoder));

/** A ring around (x, y) that stays visible on any map color: a surface-colored halo under a text-colored line. */
function ring(ctx, x, y) {
  for (const [color, width] of [[cssVar("--surface"), 4], [cssVar("--text-primary"), 1.5]]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(x, y, 6, 0, 2 * Math.PI);
    ctx.stroke();
  }
}

function leadGrid(enc, state, app) {
  const size = CELL * 16;
  const { canvas, ctx } = makeCanvas(size + 22, size + 22);
  const pattern = hatch(ctx);
  ctx.font = "10px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = cssVar("--text-secondary");
  for (let i = 0; i < 16; i++) {
    ctx.fillText(i.toString(16).toUpperCase(), 22 + i * CELL + CELL / 2, 10);
    ctx.fillText(`${i.toString(16).toUpperCase()}_`, 10, 22 + i * CELL + CELL / 2);
  }
  for (let b = 0; b < 256; b++) {
    const x = 22 + (b & 15) * CELL;
    const y = 22 + (b >> 4) * CELL;
    const lens = enc.lead(b, state.decoder);
    if (lens.length === 0) {
      ctx.fillStyle = pattern;
      ctx.fillRect(x, y, CELL - 1, CELL - 1);
      continue;
    }
    const [fill, ink] = lengthColor(lens[0]);
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, CELL - 1, CELL - 1);
    ctx.fillStyle = ink;
    ctx.fillText(lens.length > 1 ? `${lens[0]}+` : String(lens[0]), x + CELL / 2 - 0.5, y + CELL / 2);
  }
  ctx.strokeStyle = cssVar("--text-primary");
  ctx.lineWidth = 2;
  for (const b of new Set(inspected(enc, state).map((seq) => seq[0]))) ctx.strokeRect(22 + (b & 15) * CELL - 1, 22 + (b >> 4) * CELL - 1, CELL + 1, CELL + 1);
  const byteAt = (e) => {
    const c = Math.floor((e.offsetX - 22) / CELL);
    const r = Math.floor((e.offsetY - 22) / CELL);
    return c < 0 || c > 15 || r < 0 || r > 15 ? null : r * 16 + c;
  };
  canvas.addEventListener("click", (e) => {
    const b = byteAt(e);
    const v = b === null ? null : enc.decode(Uint8Array.of(b), state.decoder);
    if (v !== null) app.inspect(v);
  });
  canvas.addEventListener("pointermove", (e) => {
    const b = byteAt(e);
    if (b === null) return app.tooltip(null);
    canvas.style.cursor = enc.decode(Uint8Array.of(b), state.decoder) === null ? "" : "pointer";
    const lens = enc.lead(b, state.decoder);
    const what = lens.length === 0 ? "cannot start a sequence" : lens.length === 1 && lens[0] === 1 && enc.decode(Uint8Array.of(b), state.decoder) !== null ? `single byte, value ${enc.decode(Uint8Array.of(b), state.decoder)}` : `starts a sequence of ${lens.length > 1 ? `${lens[0]}–${lens.at(-1)}` : lens[0]} bytes`;
    app.tooltip({ x: e.clientX, y: e.clientY, title: `${enc.name}: first byte ${b.toString(16).padStart(2, "0")}`, rows: [{ enc, items: [{ bytes: what, value: null, plain: true }] }] });
  });
  canvas.addEventListener("pointerleave", () => app.tooltip(null));
  return canvas;
}

function pairMap(enc, state, app) {
  const { canvas, ctx } = makeCanvas(256 + 30, 256 + 22);
  ctx.font = "10px system-ui, sans-serif";
  ctx.fillStyle = cssVar("--text-secondary");
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  for (let i = 0; i < 16; i += 4) {
    ctx.fillText(`${i.toString(16).toUpperCase()}0`, 30 + i * 16 + 8, 10);
    ctx.fillText(`${i.toString(16).toUpperCase()}0`, 10, 22 + i * 16 + 8);
  }
  const img = ctx.createImageData(256, 256);
  const bg = cssVar("--map-invalid");
  const bgRgb = [1, 3, 5].map((i) => parseInt(bg.substr(i, 2), 16));
  const buf = new Uint8Array(2);
  const rowValid = new Uint8Array(256);
  const valid = new Uint8Array(256 * 256);
  for (let a = 0; a < 256; a++) {
    for (let b = 0; b < 256; b++) {
      buf[0] = a;
      buf[1] = b;
      const v = enc.decode(buf, state.decoder);
      if (v !== null) rowValid[a] = valid[a * 256 + b] = 1;
      const rgb = v === null ? bgRgb : seqColor(tOf(v) / MAP_BITS);
      const o = (a * 256 + b) * 4;
      img.data[o] = rgb[0];
      img.data[o + 1] = rgb[1];
      img.data[o + 2] = rgb[2];
      img.data[o + 3] = 255;
    }
  }
  // putImageData ignores the transform; draw via a temporary canvas so it scales with the DPR.
  const tmp = document.createElement("canvas");
  tmp.width = tmp.height = 256;
  tmp.getContext("2d").putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tmp, 30, 22, 256, 256);
  // Strip left of the map marking first bytes with at least one valid two-byte sequence.
  ctx.fillStyle = cssVar("--strip-bg");
  ctx.fillRect(21, 22, 5, 256);
  ctx.fillStyle = encColor(enc);
  for (let a = 0; a < 256; a++) if (rowValid[a]) ctx.fillRect(21, 21.5 + a, 5, 2);
  for (const seq of inspected(enc, state)) if (seq.length === 2) ring(ctx, 30 + seq[1] + 0.5, 22 + seq[0] + 0.5);
  // The nearest valid sequence within SNAP px of the pointer, else the (invalid) one under it; null off the map.
  const pick = (e) => {
    const fx = e.offsetX - 30;
    const fy = e.offsetY - 22;
    let best = null;
    let bestD = SNAP * SNAP;
    for (let a = Math.floor(fy) - SNAP; a <= Math.floor(fy) + SNAP; a++) {
      for (let b = Math.floor(fx) - SNAP; b <= Math.floor(fx) + SNAP; b++) {
        if (a < 0 || a > 255 || b < 0 || b > 255 || !valid[a * 256 + b]) continue;
        const d = (a + 0.5 - fy) ** 2 + (b + 0.5 - fx) ** 2;
        if (d <= bestD) [best, bestD] = [[a, b], d];
      }
    }
    if (best) return best;
    const [a, b] = [Math.floor(fy), Math.floor(fx)];
    return a < 0 || a > 255 || b < 0 || b > 255 ? null : [a, b];
  };
  const wrap = document.createElement("div");
  wrap.className = "pairmap";
  const marker = document.createElement("div");
  marker.className = "pair-hover";
  marker.hidden = true;
  wrap.append(canvas, marker);
  // A click inspects what the hover shows: click events can carry rounded coordinates, which miss 1 px stripes.
  let hovered = null;
  const hover = (e) => {
    hovered = pick(e);
    const v = hovered && enc.decode(Uint8Array.from(hovered), state.decoder);
    marker.hidden = v === null;
    canvas.style.cursor = v === null ? "" : "pointer";
    if (hovered === null) return app.tooltip(null);
    const [a, b] = hovered;
    marker.style.left = `${30 + b + 0.5}px`;
    marker.style.top = `${22 + a + 0.5}px`;
    const hex = `${a.toString(16).padStart(2, "0")} ${b.toString(16).padStart(2, "0")}`;
    app.tooltip({ x: e.clientX, y: e.clientY, title: `${enc.name}: two-byte sequence`, rows: [{ enc, items: [{ bytes: hex, value: v === null ? null : fmtValue(v) }] }] });
  };
  canvas.addEventListener("pointermove", hover);
  canvas.addEventListener("pointerdown", hover);
  canvas.addEventListener("click", () => {
    const v = hovered && enc.decode(Uint8Array.from(hovered), state.decoder);
    if (v !== null) app.inspect(v);
  });
  canvas.addEventListener("pointerleave", () => {
    hovered = null;
    marker.hidden = true;
    app.tooltip(null);
  });
  return wrap;
}

function colorbar() {
  const { canvas, ctx } = makeCanvas(300, 34);
  for (let x = 0; x < 256; x++) {
    const [r, g, b] = seqColor(x / 255);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(22 + x, 0, 1, 12);
  }
  ctx.font = "10px system-ui, sans-serif";
  ctx.fillStyle = cssVar("--text-secondary");
  ctx.textBaseline = "top";
  ctx.textAlign = "center";
  for (let k = 0; k <= MAP_BITS; k += 4) ctx.fillText(k === 0 ? "0" : `2${sup(k)}`, 22 + (k / MAP_BITS) * 255, 16);
  return canvas;
}

export function render(root, state, app) {
  const legend = document.createElement("div");
  legend.className = "bytemap-legend";
  const lens = document.createElement("div");
  lens.className = "swatches";
  lens.append("First byte → sequence length: ");
  for (const L of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
    const [fill, ink] = lengthColor(L);
    const s = document.createElement("span");
    s.className = "swatch-cell";
    s.style.background = fill;
    s.style.color = ink;
    s.textContent = L;
    lens.append(s);
  }
  const inv = document.createElement("span");
  inv.className = "swatch-cell invalid";
  inv.title = "invalid";
  lens.append(" ", inv, " invalid, “n+” several lengths possible");
  const cb = document.createElement("div");
  cb.className = "swatches";
  cb.append("Two-byte sequences → decoded value (+1, log₂); background = invalid; strip left of a map = first bytes with a valid two-byte sequence", colorbar());
  legend.append(lens, cb);
  root.append(legend);

  const grid = document.createElement("div");
  grid.className = "bytemaps";
  for (const enc of state.encodings) {
    const card = document.createElement("figure");
    card.className = "bytemap";
    const h = document.createElement("figcaption");
    h.innerHTML = `<strong></strong> <span class="muted"></span>`;
    h.firstChild.textContent = enc.name;
    h.lastChild.textContent = enc.description;
    const maps = document.createElement("div");
    maps.className = "maps";
    const l = document.createElement("div");
    l.append(Object.assign(document.createElement("div"), { className: "maplabel", textContent: "first byte (row: high nibble)" }), leadGrid(enc, state, app));
    const r = document.createElement("div");
    r.append(Object.assign(document.createElement("div"), { className: "maplabel", textContent: "two-byte sequences (row: 1st, column: 2nd byte)" }), pairMap(enc, state, app));
    maps.append(l, r);
    card.append(h, maps);
    grid.append(card);
  }
  root.append(grid);
}
