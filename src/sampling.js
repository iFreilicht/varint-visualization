// Mapping between byte sequences, plot coordinates and samples.
//
// Both axes use t = log2(v + 1), so 0 maps to t = 0 and the byte boundary 2^(8k) − 1 maps to t = 8k.
// The x position of a byte sequence depends on the x mode { index, native }.
// mode.index:
//   "be":       the bytes read as one big-endian integer (leading zero bytes are not visible,
//               so one x can stand for sequences of several lengths),
//   "shortlex": the index of the sequence when all sequences are ordered by length, then
//               lexicographically (every sequence has its own x).
// mode.native: the bytes of little-endian encodings are read last to first, so their most
//               significant byte is the primary key like in the big-endian ones; false reads
//               every encoding's bytes in the order they are written.

import { LENIENT, maxValueOf, STRICT } from "./encodings.js";

export const tOf = (v) => Math.log2(Number(v) + 1);

/** Largest integer v with tOf(v) <= t. */
export function vFloor(t) {
  if (t <= 0) return 0n;
  const p = 2 ** t;
  return p < 2 ** 52 ? BigInt(Math.floor(p - 1)) : BigInt(Math.floor(p)) - 1n;
}

/** Smallest integer v with tOf(v) >= t. */
export function vCeil(t) {
  const v = vFloor(t);
  return tOf(v) < t ? v + 1n : v;
}

// Axis scales. fwd maps a value to axis units, ceil returns the smallest value at or after an axis
// position, floor the largest value at or before it.
export const SCALES = {
  log: {
    fwd: tOf,
    ceil: vCeil,
    floor: vFloor,
    toValue: (u) => 2 ** u - 1,
    fromValue: (v) => Math.log2(v + 1),
  },
  linear: {
    fwd: (v) => Number(v),
    ceil: (u) => (u <= 0 ? 0n : BigInt(Math.ceil(u))),
    floor: (u) => (u <= 0 ? 0n : BigInt(Math.floor(u))),
    toValue: (u) => u,
    fromValue: (v) => v,
  },
};

// SHORTLEX_START[L] = index of the first sequence of length L.
export const SHORTLEX_START = [0n, 0n];
for (let L = 2; L <= 11; L++) SHORTLEX_START[L] = SHORTLEX_START[L - 1] + (1n << BigInt(8 * (L - 1)));

/** Whether mode reads the bytes of enc last to first. */
export const reversed = (enc, mode) => mode.native && enc.littleEndian === true;

export function xOfBytes(bytes, mode, enc) {
  let v = 0n;
  for (const b of reversed(enc, mode) ? Array.from(bytes).reverse() : bytes) v = (v << 8n) | BigInt(b);
  return mode.index === "be" ? v : SHORTLEX_START[bytes.length] + v;
}

export function maxX(enc, mode) {
  const L = Math.max(...enc.lengths);
  return mode.index === "be" ? (1n << BigInt(8 * L)) - 1n : SHORTLEX_START[L + 1] - 1n;
}

function hexBytes(v, minLen) {
  let h = v.toString(16);
  if (h.length & 1) h = "0" + h;
  const n = Math.max(minLen, h.length / 2);
  const out = new Uint8Array(n);
  const off = n - h.length / 2;
  for (let i = 0; i < h.length / 2; i++) out[off + i] = parseInt(h.substr(2 * i, 2), 16);
  return out;
}

/** The byte sequences an encoding could have at position x. */
export function candidates(enc, x, mode) {
  if (mode.index === "be") {
    const raw = hexBytes(x, 1);
    const out = [];
    for (const L of enc.lengths) {
      if (L < raw.length) continue;
      if (L === raw.length) out.push(raw);
      else {
        const b = new Uint8Array(L);
        b.set(raw, L - raw.length);
        out.push(b);
      }
    }
    return reversed(enc, mode) ? out.map((b) => b.slice().reverse()) : out;
  }
  let L = 1;
  while (L < 10 && SHORTLEX_START[L + 1] <= x) L++;
  if (!enc.lengths.includes(L)) return [];
  const b = hexBytes(x - SHORTLEX_START[L], L);
  return [reversed(enc, mode) ? b.reverse() : b];
}

/** Small deterministic PRNG (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Samples the integers in [lo, hi): all of them if there are at most k, else k pseudo-random ones.
 * Calls visit(x) for each.
 */
export function sampleRange(lo, hi, k, seed, visit) {
  if (hi <= lo) return 0;
  const span = hi - lo;
  if (span <= BigInt(k)) {
    for (let x = lo; x < hi; x++) visit(x);
    return Number(span);
  }
  const r = rng(seed);
  for (let i = 0; i < k; i++) visit(sampleOne(lo, hi, r));
  return k;
}

// ---------------------------------------------------------------------------
// Value range of the canonical sequences in an x window

const lengthStarts = [new WeakMap(), new WeakMap(), new WeakMap()];

/** The encodable value at or after v, or null past the encoding's maximum. */
function snapUp(enc, v, decoder = STRICT) {
  const max = maxValueOf(enc, decoder);
  while (v <= max) {
    const b = enc.encode(v, decoder);
    if (b) return { v, b };
    v++;
  }
  return null;
}

/** Per canonical encoded length of enc: the (contiguous) value interval [lo, hi] using it. */
function lengthIntervals(enc, decoder = STRICT) {
  const cache = lengthStarts[decoder];
  if (!cache.has(enc)) {
    const ls = enc.lengths;
    const max = maxValueOf(enc, decoder);
    const starts = ls.map((L) => {
      let lo = 0n;
      let hi = max + 1n;
      while (lo < hi) {
        const mid = (lo + hi) >> 1n;
        const s = snapUp(enc, mid, decoder);
        if (s && s.b.length >= L) hi = mid;
        else lo = mid + 1n;
      }
      return lo;
    });
    cache.set(
      enc,
      ls.map((L, i) => ({ L, lo: starts[i], hi: (i + 1 < ls.length ? starts[i + 1] : max + 1n) - 1n })).filter((r) => r.lo <= r.hi),
    );
  }
  return cache.get(enc);
}

/** What the canonical encoding of v looks like: its length, "out of range" past the maximum or "not encodable" inside a gap. */
function encodingState(enc, v, decoder = STRICT) {
  if (v > maxValueOf(enc, decoder)) return "out of range";
  return enc.encode(v, decoder)?.length ?? "not encodable";
}

/** Whether v and v + 1 differ in the length of their canonical encodings, or in being out of range or not encodable. */
export function isBoundary(enc, v, decoder = STRICT) {
  return encodingState(enc, v, decoder) !== encodingState(enc, v + 1n, decoder);
}

/** The values v (ascending) where the state of enc (see isBoundary) changes from v to v + 1. */
export function boundaries(enc, decoder = STRICT) {
  const points = lengthIntervals(enc, decoder).map(({ lo }) => lo - 1n);
  points.push(maxValueOf(enc, decoder));
  if (decoder >= STRICT && enc.strictGap) points.push(enc.strictGap[0] - 1n, enc.strictGap[1]);
  return [...new Set(points)].filter((v) => v >= 0n && isBoundary(enc, v, decoder)).sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
}

/** The nearest boundary of any of encs after (dir 1) or before (dir -1) v, or null. */
export function nextBoundary(encs, v, dir, decoder = STRICT) {
  let best = null;
  for (const enc of encs) {
    for (const b of boundaries(enc, decoder)) {
      if (dir > 0 ? b > v && (best === null || b < best) : b < v && (best === null || b > best)) best = b;
    }
  }
  return best;
}

/**
 * Smallest and largest value of the canonical sequences (those encode() would produce in the decoder mode, so no
 * over-long forms) whose x lies in [xlo, xhi], or null if there are none.
 */
export function canonicalValueRange(enc, mode, xlo, xhi, decoder = STRICT) {
  const xAt = (v) => {
    const s = snapUp(enc, v, decoder);
    return s ? xOfBytes(s.b, mode, enc) : null;
  };
  let min = null;
  let max = null;
  const add = (lo, hi) => {
    if (min === null || lo < min) min = lo;
    if (max === null || hi > max) max = hi;
  };
  // Largest v in [lo, hi] with pred(v) true, given that pred holds for a prefix; lo - 1n if none.
  const lastTrue = (lo, hi, pred) => {
    let a = lo;
    let b = hi + 1n;
    while (a < b) {
      const mid = (a + b) >> 1n;
      if (pred(mid)) a = mid + 1n;
      else b = mid;
    }
    return a - 1n;
  };
  for (const { lo, hi } of lengthIntervals(enc, decoder)) {
    if (!enc.littleEndian || reversed(enc, mode)) {
      // x grows with the value within one length.
      const first = snapUp(enc, lastTrue(lo, hi, (v) => (xAt(v) ?? 1n << 200n) < xlo) + 1n);
      const last = lastTrue(lo, hi, (v) => (xAt(v) ?? 1n << 200n) <= xhi);
      if (first && first.v <= last && first.v <= hi) add(first.v, last);
    } else {
      // The bytes are permuted, so x is scattered over the values: enumerate or sample, both along
      // x (finds the canonical sequences of formats where all are) and along the values.
      const N = 1 << 16;
      const test = (v) => {
        const x = xAt(v);
        if (x !== null && x >= xlo && x <= xhi) add(v, v);
      };
      const visitX = (x) => {
        for (const bytes of candidates(enc, x, mode)) {
          const y = enc.decode(bytes, LENIENT);
          const canon = y === null ? null : enc.encode(y, decoder);
          if (canon && canon.length === bytes.length && canon.every((c, i) => c === bytes[i]) && y >= lo && y <= hi) add(y, y);
        }
      };
      const span = hi - lo + 1n;
      if (xhi - xlo < BigInt(N)) {
        for (let x = xlo; x <= xhi; x++) visitX(x);
        continue;
      }
      const r = rng(lo === 0n ? 1 : Number(lo & 0xffffn));
      sampleRange(xlo, xhi + 1n, N / 4, 1, visitX);
      if (span <= BigInt(N / 2)) for (let v = lo; v <= hi; v++) test(v);
      else {
        test(lo);
        test(hi);
        const t0 = tOf(lo);
        const t1 = tOf(hi);
        for (let i = 0; i < N / 4; i++) {
          test(sampleOne(lo, hi + 1n, r));
          test(clampBig(vFloor(t0 + r() * (t1 - t0)), lo, hi));
        }
      }
    }
  }
  return min === null ? null : [min, max];
}

const clampBig = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function sampleOne(lo, hi, r) {
  const span = hi - lo;
  return span < 1n << 52n ? lo + BigInt(Math.floor(r() * Number(span))) : lo + ((span * BigInt(Math.floor(r() * 2 ** 52))) >> 52n);
}
