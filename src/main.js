import { DECODER_NAMES, ENCODINGS, CANONICAL, byId, maxValueOf, toHex } from "./encodings.js";
import { canonicalValueRange, isBoundary, maxX, nextBoundary, reversed, SCALES, SHORTLEX_START, tOf, xOfBytes } from "./sampling.js";
import { encColor, fmtValue, fmtX } from "./chart.js";
import { renderDataflow } from "./dataflow.js";
import * as functionView from "./views/function.js";
import * as lengthsView from "./views/lengths.js";
import * as bytemapView from "./views/bytemap.js";

const VIEWS = { function: functionView, lengths: lengthsView, bytemap: bytemapView };

const state = {
  view: "function",
  xMode: "shortlex",
  xOrder: "native",
  scale: "log",
  layout: "overlay",
  decoder: CANONICAL,
  theme: "system",
  enabled: new Set(ENCODINGS.map((e) => e.id)),
  range: null,
  inspect: 255n,
  /** The x mode in the form src/sampling.js takes. */
  get x() {
    return { index: this.xMode, native: this.xOrder === "native" };
  },
  get encodings() {
    return ENCODINGS.filter((e) => this.enabled.has(e.id));
  },
};

// ---------------------------------------------------------------------------
// URL hash <-> state

function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  if (VIEWS[p.get("view")]) state.view = p.get("view");
  if (["be", "shortlex"].includes(p.get("x"))) state.xMode = p.get("x");
  if (["native", "wire"].includes(p.get("order"))) state.xOrder = p.get("order");
  if (SCALES[p.get("scale")]) state.scale = p.get("scale");
  if (["multiples", "overlay"].includes(p.get("layout"))) state.layout = p.get("layout");
  if (DECODER_NAMES.includes(p.get("decoder"))) state.decoder = DECODER_NAMES.indexOf(p.get("decoder"));
  if (["system", "light", "dark"].includes(p.get("theme"))) state.theme = p.get("theme");
  if (p.has("enc")) state.enabled = new Set(p.get("enc").split(",").filter((id) => byId[id]));
  if (p.has("range")) {
    const [x0, x1, y0, y1] = p.get("range").split(",").map(Number);
    if ([x0, x1, y0, y1].every(Number.isFinite)) state.range = { x0, x1, y0, y1 };
  }
  if (p.has("value")) state.inspect = parseValue(p.get("value"));
}

function writeHash() {
  const p = new URLSearchParams();
  p.set("view", state.view);
  p.set("x", state.xMode);
  p.set("order", state.xOrder);
  p.set("scale", state.scale);
  p.set("layout", state.layout);
  p.set("decoder", DECODER_NAMES[state.decoder]);
  if (state.theme !== "system") p.set("theme", state.theme);
  if (state.enabled.size !== ENCODINGS.length) p.set("enc", [...state.enabled].join(","));
  if (state.range) p.set("range", [state.range.x0, state.range.x1, state.range.y0, state.range.y1].map((v) => +v.toPrecision(12)).join(","));
  if (state.inspect !== null) p.set("value", state.inspect.toString());
  history.replaceState(null, "", `#${p}`);
}

// ---------------------------------------------------------------------------
// Value input: decimal, 0x hex, 0b binary, with + - * ^ (e.g. 2^64-1).

export function parseValue(text) {
  const s = text.replace(/[\s_,]/g, "");
  if (!s) return null;
  let i = 0;
  const num = () => {
    const m = /^(0x[0-9a-f]+|0b[01]+|\d+)/i.exec(s.slice(i));
    if (!m) throw new Error("number expected");
    i += m[0].length;
    return BigInt(m[0]);
  };
  const atom = () => {
    if (s[i] === "(") {
      i++;
      const v = expr();
      if (s[i++] !== ")") throw new Error(") expected");
      return v;
    }
    return num();
  };
  const pow = () => {
    const b = atom();
    if (s[i] === "^" || s.startsWith("**", i)) {
      i += s[i] === "^" ? 1 : 2;
      return b ** pow();
    }
    return b;
  };
  const term = () => {
    let v = pow();
    while (s[i] === "*" && s[i + 1] !== "*") {
      i++;
      v *= pow();
    }
    return v;
  };
  const expr = () => {
    let v = term();
    while (s[i] === "+" || s[i] === "-") v = s[i++] === "+" ? v + term() : v - term();
    return v;
  };
  try {
    const v = expr();
    return i === s.length && v >= 0n && v < 1n << 128n ? v : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Ranges

function defaultRange() {
  const encs = state.encodings.length ? state.encodings : ENCODINGS;
  // Shortlex indices overshoot 2^(8k) by a fraction of a percent, which must not add another byte.
  const up8 = (t, eps = 1e-9) => Math.ceil(t / 8 - eps) * 8;
  const S = SCALES[state.scale];
  return {
    x0: 0,
    x1: S.fromValue(2 ** up8(Math.max(...encs.map((e) => tOf(maxX(e, state.x)))), 0.01) - 1),
    y0: 0,
    y1: S.fromValue(2 ** up8(Math.max(...encs.map((e) => tOf(maxValueOf(e, state.decoder))))) - 1),
  };
}

function clampRange(r) {
  const d = defaultRange();
  const minSpan = state.scale === "log" ? 1e-9 : 4;
  const clamp1 = (a, b, lo, hi) => {
    b = Math.max(b, a + minSpan);
    // Leave a window that fits untouched (shifting it by rounding error would move its ends off the byte boundaries).
    if (a >= lo && b <= hi) return [a, b];
    const span = Math.min(b - a, hi - lo);
    a = a < lo ? lo : hi - span;
    return [a, a + span];
  };
  const [x0, x1] = clamp1(r.x0, r.x1, d.x0, d.x1);
  const [y0, y1] = clamp1(r.y0, r.y1, d.y0, d.y1);
  return { x0, x1, y0, y1 };
}

// ---------------------------------------------------------------------------
// Rendering

const chartRoot = document.getElementById("chart");
const tooltipEl = document.getElementById("tooltip");
let frame = 0;

function render() {
  frame = 0;
  document.documentElement.dataset.theme = state.theme === "system" ? "" : state.theme;
  if (state.theme === "system") delete document.documentElement.dataset.theme;
  const view = { ...state, encodings: state.encodings, range: state.range ? clampRange(state.range) : defaultRange() };
  // Emptying the chart and the inspector shrinks the page, which makes the browser clamp the scroll position; restore it afterwards.
  const { scrollX, scrollY } = window;
  chartRoot.replaceChildren();
  app.tooltip(null);
  document.querySelectorAll("[data-for-view]").forEach((el) => (el.hidden = !el.dataset.forView.split(" ").includes(state.view)));
  if (view.encodings.length === 0) {
    chartRoot.textContent = "Select at least one encoding.";
  } else {
    VIEWS[state.view].render(chartRoot, view, app);
  }
  syncZoomControls(state.range ? view.range : null);
  renderInspector();
  writeHash();
  window.scrollTo(scrollX, scrollY);
}

function scheduleRender() {
  if (!frame) frame = requestAnimationFrame(render);
}

const app = {
  setRange(r) {
    state.range = r ? clampRange(r) : null;
    scheduleRender();
  },
  inspect: setInspect,
  tooltip(t) {
    if (!t) {
      tooltipEl.hidden = true;
      return;
    }
    tooltipEl.replaceChildren();
    const h = document.createElement("div");
    h.className = "tt-title";
    h.textContent = t.title;
    tooltipEl.append(h);
    for (const { enc, items, label } of t.rows) {
      const row = document.createElement("div");
      row.className = "tt-row";
      const sw = document.createElement("span");
      sw.className = "swatch";
      sw.style.background = encColor(enc);
      const name = document.createElement("span");
      name.className = "tt-name";
      name.textContent = label ?? enc.name;
      const val = document.createElement("span");
      val.className = "tt-val";
      if (items.length === 0) val.textContent = "—";
      for (const it of items) {
        const line = document.createElement("div");
        if (it.plain) line.textContent = it.value ? `${it.bytes} · ${it.value}` : it.bytes;
        else line.innerHTML = `<code></code> → <span></span>`;
        if (!it.plain) {
          line.firstChild.textContent = it.bytes;
          line.lastChild.textContent = it.value ?? "invalid";
          if (it.value === null) line.classList.add("muted");
        }
        val.append(line);
      }
      row.append(sw, name, val);
      tooltipEl.append(row);
    }
    tooltipEl.hidden = false;
    const pad = 14;
    const { width, height } = tooltipEl.getBoundingClientRect();
    let x = t.x + pad;
    let y = t.y + pad;
    if (x + width > window.innerWidth - 4) x = t.x - pad - width;
    if (y + height > window.innerHeight - 4) y = Math.max(4, t.y - pad - height);
    tooltipEl.style.left = `${x + window.scrollX}px`;
    tooltipEl.style.top = `${y + window.scrollY}px`;
  },
};

// ---------------------------------------------------------------------------
// Inspector table

const MAX_VALUE = (1n << 128n) - 1n;

/** Sets the inspected value (null clears it) and mirrors it into the input. */
function setInspect(v) {
  state.inspect = v;
  const input = document.getElementById("inspect");
  input.value = v === null ? "" : v.toString();
  input.setAttribute("aria-invalid", "false");
  scheduleRender();
}

/** Moves the inspected value by delta; an empty or invalid input starts at 0. */
function stepInspect(delta) {
  if (state.inspect === null) return setInspect(0n);
  const v = state.inspect + delta;
  setInspect(v < 0n ? 0n : v > MAX_VALUE ? MAX_VALUE : v);
}

/** Jumps to the next (dir 1) or previous (dir -1) value whose encoding state (length, out of range, not encodable) differs from value + 1 in a selected encoding. */
function jumpBoundary(dir) {
  const b = nextBoundary(state.encodings, state.inspect ?? 0n, dir, state.decoder);
  if (b !== null) setInspect(b);
}

const X_HEADERS = { be: "x (bytes as integer)", shortlex: "x (shortlex index)" };

/** A table of v in every selected encoding; the bytes and x follow the selected x mode. Rows whose state changes between the inspected value and value + 1 are highlighted. */
function inspectTable(id, title, v) {
  const base = state.inspect;
  const section = document.createElement("div");
  section.id = id;
  const h = document.createElement("h3");
  h.textContent = `${title} = ${fmtValue(v)}${v < 1_000_000_000_000n ? ` = 0x${v.toString(16)}` : ""}`;
  const table = document.createElement("table");
  const head = ["Encoding", state.xOrder === "native" ? "Canonical bytes (native order)" : "Canonical bytes", "Length", "Representations", X_HEADERS[state.xMode]];
  const tr0 = document.createElement("tr");
  for (const t of head) tr0.append(Object.assign(document.createElement("th"), { scope: "col", textContent: t }));
  tr0.children[3].title = "How many byte sequences decode to this value (with the selected decoder mode)";
  table.createTHead().append(tr0);
  const body = table.createTBody();
  for (const enc of state.encodings) {
    const tr = document.createElement("tr");
    if (isBoundary(enc, base, state.decoder)) tr.className = "boundary";
    const max = maxValueOf(enc, state.decoder);
    const b = v > max ? null : enc.encode(v, state.decoder);
    const shown = b && reversed(enc, state.x) ? Array.from(b).reverse() : b;
    const cells = [enc.name, b ? toHex(shown) : v > max ? "out of range" : "not encodable", b ? String(b.length) : "", String(v > max ? 0 : enc.variants(v, state.decoder).length), b ? fmtX(xOfBytes(b, state.x, enc)) : ""];
    cells.forEach((c, i) => {
      const td = document.createElement(i === 0 ? "th" : "td");
      if (i === 0) {
        td.scope = "row";
        const sw = document.createElement("span");
        sw.className = "swatch";
        sw.style.background = encColor(enc);
        td.append(sw, " ");
      }
      if (i === 1 && b) td.append(Object.assign(document.createElement("code"), { textContent: c }));
      else td.append(c);
      tr.append(td);
    });
    body.append(tr);
  }
  const scroll = document.createElement("div");
  scroll.className = "table-scroll";
  scroll.append(table);
  section.append(h, scroll);
  return section;
}

function renderInspector() {
  const v = state.inspect;
  document.getElementById("inspect-status").textContent = v === null ? "" : `= ${fmtValue(v)}`;
  const none = (dir) => nextBoundary(state.encodings, v ?? 0n, dir, state.decoder) === null;
  document.getElementById("inspect-prev-boundary").disabled = none(-1);
  document.getElementById("inspect-next-boundary").disabled = none(1);
  document.getElementById("inspect-tables").replaceChildren(...(v === null ? [] : [inspectTable("inspect-v", "Value", v), inspectTable("inspect-next", "Value + 1", v + 1n)]));
  renderDataflow(document.getElementById("dataflow"), state);
}

// ---------------------------------------------------------------------------
// Controls

function syncRadios() {
  for (const [name, key] of Object.entries(RADIOS)) {
    for (const input of document.querySelectorAll(`input[name="${name}"]`)) {
      input.checked = (key === "decoder" ? DECODER_NAMES[state.decoder] : state[key]) === input.value;
    }
  }
}

const RADIOS = { view: "view", xmode: "xMode", xorder: "xOrder", scale: "scale", layout: "layout", decoder: "decoder" };

function bindRadio(name, key, map = (v) => v) {
  for (const input of document.querySelectorAll(`input[name="${name}"]`)) {
    input.addEventListener("change", () => {
      const old = state[key];
      state[key] = map(input.value);
      // A new x mode invalidates the function plot's x range; the encoded length view only uses y (values), so keep its zoom there.
      if ((key === "xMode" || key === "xOrder") && state.view === "function") app.setRange(null);
      else if ((key === "xMode" || key === "xOrder") && state.range) state.range = { ...state.range, x0: defaultRange().x0, x1: defaultRange().x1 };
      if (key === "scale" && state.range) state.range = convertRange(state.range, old, state.scale);
      scheduleRender();
    });
  }
}

function convertRange(r, from, to) {
  const c = (u) => SCALES[to].fromValue(SCALES[from].toValue(u));
  return { x0: c(r.x0), x1: c(r.x1), y0: c(r.y0), y1: c(r.y1) };
}

// Zoom window: from the boundary after `from` bytes to the one after `to` bytes. In big-endian x
// that is 256^k, in the shortlex modes the first index with more than k bytes; 0 bytes is x = 0.
const MAX_LEN = 10;
const zoomEl = (id) => document.getElementById(id);

const boundary = (k) => (state.xMode === "be" ? (k === 0 ? 0n : 1n << BigInt(8 * k)) : SHORTLEX_START[k + 1]);

const zoomLabel = (k) => `${k} byte${k === 1 ? "" : "s"}${k === 0 ? "" : ` (2^${8 * k}${k === MAX_LEN ? ", max" : ""})`}`;

// A select shows "custom" ("") for an end of the current range that is not one of the boundaries.
const zoomK = (id, custom) => (zoomEl(id).value === "" ? custom : Number(zoomEl(id).value));

/** Disables the boundaries that would leave less than one byte of range. */
function updateZoomOptions() {
  const from = zoomK("zoom-from", -1);
  const to = zoomK("zoom-to", MAX_LEN + 1);
  for (const o of zoomEl("zoom-from").options) o.disabled = o.value === "" || Number(o.value) >= to;
  for (const o of zoomEl("zoom-to").options) o.disabled = o.value === "" || Number(o.value) <= from;
}

/** Shows the current range in the selects (render() calls this, so reloads, wheel zoom and resets all agree). */
function syncZoomControls(range) {
  const S = SCALES[state.scale];
  const top = defaultRange().x1;
  // With few encodings the plot ends below 2^80, so several top boundaries coincide: the end shows the highest.
  const find = (u, last) => {
    let found = "";
    for (let k = 0; k <= MAX_LEN; k++) {
      const b = Math.min(S.fromValue(Number(boundary(k))), top);
      if (Math.abs(b - u) <= 1e-7 * Math.max(1, Math.abs(u)) && (last || found === "")) found = String(k);
    }
    return found;
  };
  zoomEl("zoom-from").value = range ? find(range.x0) : "0";
  zoomEl("zoom-to").value = range ? find(range.x1, true) : String(MAX_LEN);
  updateZoomOptions();
}

/** Zooms x to the chosen window and fits y to the canonical values in it, keeping the scale. */
function applyZoom() {
  updateZoomOptions();
  const lo = boundary(zoomK("zoom-from", 0));
  const hi = boundary(zoomK("zoom-to", MAX_LEN)) - 1n;
  const S = SCALES[state.scale];
  const full = defaultRange();
  const encs = state.encodings.length ? state.encodings : ENCODINGS;
  let vmin = null;
  let vmax = null;
  for (const enc of encs) {
    const r = canonicalValueRange(enc, state.x, lo, hi, state.decoder);
    if (!r) continue;
    if (vmin === null || r[0] < vmin) vmin = r[0];
    if (vmax === null || r[1] > vmax) vmax = r[1];
  }
  let y0 = full.y0;
  let y1 = full.y1;
  if (vmin !== null) {
    // Pad by 6% of the span (at least one log unit / a few values) so the extreme points are not on the frame.
    const a = S.fromValue(Number(vmin));
    const b = S.fromValue(Number(vmax));
    const span = Math.max(b - a, state.scale === "log" ? 1 : 4);
    const pad = span * 0.06;
    const mid = (a + b) / 2;
    y0 = Math.max(full.y0, mid - span / 2 - pad);
    y1 = Math.min(full.y1, mid + span / 2 + pad);
  }
  app.setRange({ x0: S.fromValue(Number(lo)), x1: Math.min(S.fromValue(Number(hi) + 1), full.x1), y0, y1 });
}

function initControls() {
  bindRadio("view", "view");
  bindRadio("xmode", "xMode");
  bindRadio("xorder", "xOrder");
  bindRadio("scale", "scale");
  bindRadio("layout", "layout");
  bindRadio("decoder", "decoder", (v) => DECODER_NAMES.indexOf(v));
  syncRadios();
  for (const id of ["zoom-from", "zoom-to"]) {
    zoomEl(id).append(new Option("custom", ""));
    for (let k = 0; k <= MAX_LEN; k++) zoomEl(id).append(new Option(zoomLabel(k), String(k)));
    zoomEl(id).addEventListener("change", applyZoom);
  }
  const theme = document.getElementById("theme");
  theme.value = state.theme;
  theme.addEventListener("change", () => {
    state.theme = theme.value;
    scheduleRender();
  });

  const list = document.getElementById("encodings");
  for (const enc of ENCODINGS) {
    const label = document.createElement("label");
    label.className = "enc";
    label.title = enc.description;
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = state.enabled.has(enc.id);
    cb.addEventListener("change", () => {
      cb.checked ? state.enabled.add(enc.id) : state.enabled.delete(enc.id);
      scheduleRender();
    });
    const sw = document.createElement("span");
    sw.className = "swatch";
    sw.dataset.enc = enc.reference ? "reference" : enc.id;
    label.append(cb, sw, enc.name);
    list.append(label);
  }
  const links = document.getElementById("encoding-links-list");
  for (const enc of ENCODINGS.filter((e) => e.url)) {
    const li = document.createElement("li");
    const sw = document.createElement("span");
    sw.className = "swatch";
    sw.dataset.enc = enc.id;
    const a = document.createElement("a");
    a.href = enc.url;
    a.textContent = enc.name;
    const desc = document.createElement("span");
    desc.className = "muted";
    desc.textContent = ` ${enc.description}`;
    li.append(sw, a, desc);
    links.append(li);
  }
  document.getElementById("reset-zoom").addEventListener("click", () => app.setRange(null));

  const input = document.getElementById("inspect");
  if (state.inspect !== null) input.value = state.inspect.toString();
  input.addEventListener("input", () => {
    const v = parseValue(input.value);
    input.setAttribute("aria-invalid", input.value.trim() && v === null ? "true" : "false");
    state.inspect = v;
    scheduleRender();
  });

  document.getElementById("inspect-prev-boundary").addEventListener("click", () => jumpBoundary(-1));
  document.getElementById("inspect-next-boundary").addEventListener("click", () => jumpBoundary(1));
  document.getElementById("inspect-dec").addEventListener("click", () => stepInspect(-1n));
  document.getElementById("inspect-inc").addEventListener("click", () => stepInspect(1n));
  input.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    stepInspect(e.key === "ArrowUp" ? 1n : -1n);
  });

  let resizeTimer;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(scheduleRender, 150);
  });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", scheduleRender);
}

readHash();
initControls();
render();
