import { ENCODINGS, byId, toHex } from "./encodings.js";
import { maxX, SCALES, SHORTLEX_START, tOf, xOfBytes } from "./sampling.js";
import { encColor, fmtValue, fmtX } from "./chart.js";
import * as functionView from "./views/function.js";
import * as lengthsView from "./views/lengths.js";
import * as bytemapView from "./views/bytemap.js";

const VIEWS = { function: functionView, lengths: lengthsView, bytemap: bytemapView };

const state = {
  view: "function",
  xMode: "be",
  scale: "log",
  layout: "multiples",
  strict: false,
  theme: "system",
  enabled: new Set(ENCODINGS.map((e) => e.id)),
  range: null,
  inspect: null,
  get encodings() {
    return ENCODINGS.filter((e) => this.enabled.has(e.id));
  },
};

// ---------------------------------------------------------------------------
// URL hash <-> state

function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  if (VIEWS[p.get("view")]) state.view = p.get("view");
  if (["be", "shortlex", "native"].includes(p.get("x"))) state.xMode = p.get("x");
  if (SCALES[p.get("scale")]) state.scale = p.get("scale");
  if (["multiples", "overlay"].includes(p.get("layout"))) state.layout = p.get("layout");
  if (p.has("strict")) state.strict = p.get("strict") === "1";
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
  p.set("scale", state.scale);
  p.set("layout", state.layout);
  p.set("strict", state.strict ? "1" : "0");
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
    x1: S.fromValue(2 ** up8(Math.max(...encs.map((e) => tOf(maxX(e, state.xMode)))), 0.01) - 1),
    y0: 0,
    y1: S.fromValue(2 ** up8(Math.max(...encs.map((e) => tOf(e.maxValue)))) - 1),
  };
}

function clampRange(r) {
  const d = defaultRange();
  const minSpan = state.scale === "log" ? 1e-9 : 4;
  const clamp1 = (a, b, lo, hi) => {
    let span = Math.min(Math.max(b - a, minSpan), hi - lo);
    a = Math.min(Math.max(a, lo), hi - span);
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
  chartRoot.replaceChildren();
  app.tooltip(null);
  document.querySelectorAll("[data-for-view]").forEach((el) => (el.hidden = !el.dataset.forView.split(" ").includes(state.view)));
  if (view.encodings.length === 0) {
    chartRoot.textContent = "Select at least one encoding.";
  } else {
    VIEWS[state.view].render(chartRoot, view, app);
  }
  renderInspector();
  writeHash();
}

function scheduleRender() {
  if (!frame) frame = requestAnimationFrame(render);
}

const app = {
  setRange(r) {
    state.range = r ? clampRange(r) : null;
    scheduleRender();
  },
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
    for (const { enc, items } of t.rows) {
      const row = document.createElement("div");
      row.className = "tt-row";
      const sw = document.createElement("span");
      sw.className = "swatch";
      sw.style.background = encColor(enc);
      const name = document.createElement("span");
      name.className = "tt-name";
      name.textContent = enc.name;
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

function renderInspector() {
  const body = document.querySelector("#inspector tbody");
  body.replaceChildren();
  const v = state.inspect;
  document.getElementById("inspect-status").textContent = v === null ? "" : `= ${fmtValue(v)}`;
  if (v === null) return;
  for (const enc of state.encodings) {
    const tr = document.createElement("tr");
    const b = v > enc.maxValue ? null : enc.encode(v);
    const cells = [enc.name, b ? toHex(b) : v > enc.maxValue ? "out of range" : "not encodable", b ? String(b.length) : "", b ? fmtX(xOfBytes(b, "be", enc)) : "", b ? fmtX(xOfBytes(b, "shortlex", enc)) : "", b ? fmtX(xOfBytes(b, "native", enc)) : ""];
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
}

// ---------------------------------------------------------------------------
// Controls

function syncRadios() {
  for (const [name, key] of Object.entries(RADIOS)) {
    for (const input of document.querySelectorAll(`input[name="${name}"]`)) {
      const v = state[key];
      input.checked = typeof v === "boolean" ? (v ? "1" : "0") === input.value : v === input.value;
    }
  }
}

const RADIOS = { view: "view", xmode: "xMode", scale: "scale", layout: "layout", strict: "strict" };

function bindRadio(name, key, map = (v) => v) {
  for (const input of document.querySelectorAll(`input[name="${name}"]`)) {
    input.addEventListener("change", () => {
      const old = state[key];
      state[key] = map(input.value);
      if (key === "xMode") state.range = null;
      if (key === "scale" && state.range) state.range = convertRange(state.range, old, state.scale);
      scheduleRender();
    });
  }
}

function convertRange(r, from, to) {
  const c = (u) => SCALES[to].fromValue(SCALES[from].toValue(u));
  return { x0: c(r.x0), x1: c(r.x1), y0: c(r.y0), y1: c(r.y1) };
}

// Zoom presets: x as [byte length, first, last] in big-endian terms, y as values; null = everything.
const PRESETS = [
  { label: "everything", range: null },
  { label: "1–2 byte sequences", scale: "log", x: [1, 0, 0xffff], y: [0, 2 ** 17 - 1] },
  { label: "2 bytes 80 00 … ff ff", scale: "linear", x: [2, 0x8000, 0xffff], y: [0, 17000] },
  { label: "2 bytes f8 00 … ff ff", scale: "linear", x: [2, 0xf800, 0xffff], y: [0, 1024] },
  { label: "3 bytes 80 00 00 … ff ff ff", scale: "linear", x: [3, 0x800000, 0xffffff], y: [0, 2_200_000] },
  { label: "9–10 bytes", scale: "log", x: [9, 2 ** 64, 2 ** 80 - 1], y: [2 ** 50, 2 ** 64] },
];

function applyPreset(p) {
  if (!p.x) return app.setRange(null);
  if (p.scale) state.scale = p.scale;
  syncRadios();
  const off = state.xMode === "be" ? 0 : Number(SHORTLEX_START[p.x[0]]);
  const S = SCALES[state.scale];
  app.setRange({ x0: S.fromValue(p.x[1] + off), x1: S.fromValue(p.x[2] + off + 1), y0: S.fromValue(p.y[0]), y1: S.fromValue(p.y[1]) });
}

function initControls() {
  bindRadio("view", "view");
  bindRadio("xmode", "xMode");
  bindRadio("scale", "scale");
  bindRadio("layout", "layout");
  bindRadio("strict", "strict", (v) => v === "1");
  syncRadios();
  const presets = document.getElementById("presets");
  PRESETS.forEach((p, i) => presets.append(new Option(p.label, String(i))));
  presets.addEventListener("change", () => {
    if (presets.value !== "") applyPreset(PRESETS[Number(presets.value)]);
    presets.value = "";
  });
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
  document.getElementById("reset-zoom").addEventListener("click", () => app.setRange(null));

  const input = document.getElementById("inspect");
  if (state.inspect !== null) input.value = state.inspect.toString();
  input.addEventListener("input", () => {
    const v = parseValue(input.value);
    input.setAttribute("aria-invalid", input.value.trim() && v === null ? "true" : "false");
    state.inspect = v;
    scheduleRender();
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
