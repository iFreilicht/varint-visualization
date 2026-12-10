// Bit dataflow diagrams for the inspected value: for every byte sequence that decodes to it, the
// bits of each byte split into fields by role (enc.explain), lines from the payload fields to their
// place in the payload, the payload regrouped into hex digits, and the offset step if any.
import { maxValueOf, toHex } from "./encodings.js";
import { reversed } from "./sampling.js";
import { encColor } from "./chart.js";

const SVG = "http://www.w3.org/2000/svg";
const CW = 13; // bit cell width
const CH = 20; // bit cell height
const GAP = 14; // between bytes
const PAD = 6; // left and right margin
const CHAR = 6.7; // approximate width of a label character (11px monospace)
const EMPTY_W = 2 * 8 * CW + GAP + 2 * PAD; // out of range / not encodable placeholder: as wide as two bytes
const EMPTY_H = 176; // and as tall as a diagram with one label row and one sum line
const ROLES = [
  ["length", "length / tag"],
  ["marker", "marker"],
  ["payload", "payload"],
];

function svgEl(tag, attrs = {}, text = null) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text !== null) el.textContent = text;
  return el;
}

const html = (tag, className = "", text = null) => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== null) el.textContent = text;
  return el;
};

const fmtNum = (v) => `${v.toLocaleString("en-US")} = 0x${v.toString(16)}`;

/** One diagram for byte sequence b of enc. */
function diagram(enc, b, flip) {
  const { fields, offset } = enc.explain(b);
  const L = b.length;
  const byteX = (i) => PAD + (flip ? L - 1 - i : i) * (8 * CW + GAP);
  const right = PAD + L * 8 * CW + (L - 1) * GAP;

  // Field positions (bit offset from the byte's most significant bit).
  let pos = 0;
  let last = -1;
  for (const f of fields) {
    if (f.byte !== last) pos = 0;
    last = f.byte;
    f.x = byteX(f.byte) + pos * CW;
    f.w = f.len * CW;
    pos += f.len;
  }

  // Label rows: greedy, first row where the label does not overlap the previous one.
  const rowEnds = [];
  for (const f of fields.filter((f) => f.label).sort((p, q) => p.x - q.x)) {
    const w = f.label.length * CHAR;
    const cx = f.x + f.w / 2;
    const left = Math.max(0, cx - w / 2);
    let row = rowEnds.findIndex((end) => left >= end + 6);
    if (row < 0) row = rowEnds.push(0) - 1;
    rowEnds[row] = left + w;
    f.labelRow = row;
    f.labelX = left + w / 2;
  }

  const yHex = 12;
  const yBits = 18;
  const yLabels = yBits + CH + 13;
  const yPay = yLabels + rowEnds.length * 14 + 30;
  const yDigits = yPay + CH + 15;
  const width = Math.max(right, ...rowEnds) + PAD;
  const svg = svgEl("svg", { width, height: yDigits + 6, class: "df-svg", role: "img" });

  // Bytes: hex above, field rectangles with their bits, byte outline.
  for (let i = 0; i < L; i++) {
    svg.append(svgEl("text", { x: byteX(i) + 4 * CW, y: yHex, class: "df-hex" }, b[i].toString(16).padStart(2, "0")));
  }
  for (const f of fields) {
    const g = svgEl("g", { class: `df-field df-${f.role}` });
    if (f.title) g.append(svgEl("title", {}, f.title));
    g.append(svgEl("rect", { x: f.x, y: yBits, width: f.w, height: CH }));
    const bits = f.bits.toString(2).padStart(f.len, "0");
    for (let k = 0; k < f.len; k++) g.append(svgEl("text", { x: f.x + (k + 0.5) * CW, y: yBits + CH / 2, class: "df-bit" }, bits[k]));
    svg.append(g);
    if (f.x > byteX(f.byte)) svg.append(svgEl("line", { x1: f.x, x2: f.x, y1: yBits, y2: yBits + CH, class: "df-divider" }));
  }
  for (let i = 0; i < L; i++) svg.append(svgEl("rect", { x: byteX(i), y: yBits, width: 8 * CW, height: CH, class: "df-byte" }));

  // Payload: fields in rank order, right-aligned under the bytes, padded on the left to whole hex digits.
  const payload = fields.filter((f) => f.role === "payload").sort((p, q) => p.rank - q.rank);
  const P = payload.reduce((n, f) => n + f.len, 0);
  const pad = (4 - (P % 4)) % 4;
  const x0 = right - (P + pad) * CW;
  const raw = payload.reduce((v, f) => (v << BigInt(f.len)) | BigInt(f.bits), 0n);
  for (let k = 0; k < pad; k++) svg.append(svgEl("text", { x: x0 + (k + 0.5) * CW, y: yPay + CH / 2, class: "df-bit df-padbit" }, "0"));
  let px = x0 + pad * CW;
  const flows = svgEl("g", { class: "df-flows" });
  for (const f of payload) {
    const gx = px + f.w / 2;
    const fx = f.x + f.w / 2;
    const y1 = yBits + CH;
    const y2 = yPay - 5;
    const mid = (y1 + y2) / 2;
    flows.append(svgEl("path", { d: `M${fx},${y1} C${fx},${mid} ${gx},${mid} ${gx},${y2}`, class: "df-flow" }));
    flows.append(svgEl("path", { d: `M${px + 2},${y2 + 3} V${y2} H${px + f.w - 2} V${y2 + 3}`, class: "df-flow" }));
    const g = svgEl("g", { class: "df-field df-payload" });
    g.append(svgEl("rect", { x: px, y: yPay, width: f.w, height: CH }));
    const bits = f.bits.toString(2).padStart(f.len, "0");
    for (let k = 0; k < f.len; k++) g.append(svgEl("text", { x: px + (k + 0.5) * CW, y: yPay + CH / 2, class: "df-bit" }, bits[k]));
    svg.append(g);
    if (px > x0 + pad * CW) svg.append(svgEl("line", { x1: px, x2: px, y1: yPay, y2: yPay + CH, class: "df-group" }));
    px += f.w;
  }
  svg.prepend(flows);
  svg.append(svgEl("rect", { x: x0 + pad * CW, y: yPay, width: P * CW, height: CH, class: "df-byte" }));

  // Hex digits under every 4 payload bits, with ticks between them.
  const digits = raw.toString(16).padStart((P + pad) / 4, "0");
  for (let d = 0; d < digits.length; d++) {
    const nx = x0 + d * 4 * CW;
    if (d > 0) svg.append(svgEl("line", { x1: nx, x2: nx, y1: yPay + CH + 1, y2: yPay + CH + 6, class: "df-tick" }));
    svg.append(svgEl("text", { x: nx + 2 * CW, y: yDigits, class: "df-hex" }, digits[d]));
  }

  // Labels last, so their halo covers the lines that pass behind them.
  for (const f of fields) {
    if (f.label) {
      const t = svgEl("text", { x: f.labelX, y: yLabels + f.labelRow * 14, class: "df-label" }, f.label);
      if (f.title) t.append(svgEl("title", {}, f.title));
      svg.append(t);
    }
  }

  // The arithmetic after the payload.
  const sum = html("div", "df-sum");
  const line = (op, name, value, note = "") => {
    const row = html("div");
    row.append(html("span", "df-op", op), html("span", "df-name", name), html("code", "", value));
    if (note) row.append(html("span", "muted", ` (${note})`));
    sum.append(row);
  };
  if (offset) {
    line("", "payload", fmtNum(raw));
    line("+", "offset", offset.value.toLocaleString("en-US"), offset.label);
    line("=", "value", fmtNum(raw + offset.value));
  } else {
    line("=", "value", fmtNum(raw));
  }

  const scroll = html("div", "df-scroll");
  scroll.append(svg);
  return [scroll, sum];
}

let lastKey = null;

/** Fills root with the dataflow diagrams of state.inspect in every selected encoding (skipped while nothing changed). */
export function renderDataflow(root, state) {
  const v = state.inspect;
  const key = v === null ? null : [v, state.decoder, state.x.native, ...state.encodings.map((e) => e.id)].join("|");
  if (key === lastKey && root.childElementCount) return;
  lastKey = key;
  if (v === null) return root.replaceChildren();

  const h = html("h3", "", `Bit dataflow of ${v.toLocaleString("en-US")}`);
  const legend = html("p", "df-legend hint");
  for (const [role, name] of ROLES) {
    const sw = html("span", `df-swatch df-${role}`);
    legend.append(sw, `${name} `);
  }
  legend.append(" · The lines carry each payload field to its place in the value; hover a field or label for what it means. With Native byte order, little-endian encodings are drawn last byte first.");
  const list = html("div", "df-list");
  for (const enc of state.encodings) {
    const fig = html("figure", "df");
    const cap = html("figcaption");
    const sw = html("span", "swatch");
    sw.style.background = encColor(enc);
    cap.append(sw, html("strong", "", enc.name));
    fig.append(cap);
    const variants = v > maxValueOf(enc, state.decoder) ? [] : enc.variants(v, state.decoder);
    if (variants.length === 0) {
      // A placeholder the size of a typical two-byte diagram, so it reads as "no diagram" rather than a caption.
      const empty = html("div", "df-variant df-empty");
      empty.style.width = `${EMPTY_W}px`;
      empty.style.height = `${EMPTY_H}px`;
      empty.append(html("span", "", v > maxValueOf(enc, state.decoder) ? "out of range" : "not encodable"));
      fig.append(empty);
      list.append(fig);
      continue;
    }
    const flip = reversed(enc, state.x);
    const canonical = toHex(enc.encode(v, state.decoder));
    for (const b of variants) {
      const sub = html("div", "df-variant");
      const head = html("div", "df-head");
      head.append(html("code", "", toHex(flip ? Array.from(b).reverse() : b)));
      if (toHex(b) !== canonical) head.append(html("span", "df-tag", "over-long"));
      if (flip) head.append(html("span", "df-tag", "last byte first"));
      sub.append(head, ...diagram(enc, b, flip));
      fig.append(sub);
    }
    list.append(fig);
  }
  root.replaceChildren(h, legend, list);
}
