// Mapping between byte sequences, plot coordinates and samples.
//
// Both axes use t = log2(v + 1), so 0 maps to t = 0 and the byte boundary 2^(8k) − 1 maps to t = 8k.
// The x position of a byte sequence depends on the x mode:
//   "be":       the bytes read as one big-endian integer (leading zero bytes are not visible,
//               so one x can stand for sequences of several lengths),
//   "shortlex": the index of the sequence when all sequences are ordered by length, then
//               lexicographically (every sequence has its own x),
//   "native":   shortlex, but the bytes of little-endian encodings are compared last to first,
//               so their most significant byte is the primary key like in the big-endian ones.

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
const reversed = (enc, mode) => mode === "native" && enc.littleEndian === true;

export function xOfBytes(bytes, mode, enc) {
  let v = 0n;
  for (const b of reversed(enc, mode) ? Array.from(bytes).reverse() : bytes) v = (v << 8n) | BigInt(b);
  return mode === "be" ? v : SHORTLEX_START[bytes.length] + v;
}

export function maxX(enc, mode) {
  const L = Math.max(...enc.lengths);
  return mode === "be" ? (1n << BigInt(8 * L)) - 1n : SHORTLEX_START[L + 1] - 1n;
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
  if (mode === "be") {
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
    return out;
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
  const small = span < 1n << 52n;
  const spanN = Number(span);
  for (let i = 0; i < k; i++) {
    const x = small ? lo + BigInt(Math.floor(r() * spanN)) : lo + ((span * BigInt(Math.floor(r() * 2 ** 52))) >> 52n);
    visit(x);
  }
  return k;
}
