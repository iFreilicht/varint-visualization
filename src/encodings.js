// Decoders and canonical encoders for every format shown.
//
// decode(bytes, strict) returns the value (BigInt) if `bytes` is exactly one complete, valid
// sequence, otherwise null. `strict` enables the canonicality checks a format's spec or reference
// decoder demands (or that a careful implementation would add); formats without such checks ignore it.
// encode(value, strict = true) returns the canonical (shortest) sequence that the decoder in that mode accepts, or null if the value is not encodable.
// maxValue is the largest encodable value; maxValueLenient (optional) is the one for lenient mode.
// lead(b, strict) returns the total sequence lengths a sequence starting with byte b can have.
// variants(v, strict) returns every sequence that decodes to v (only the canonical one when strict).
// littleEndian is true when the last byte of a sequence is the most significant one (the native byte order then sorts by it).

export const U64_MAX = (1n << 64n) - 1n;

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

/** Big-endian integer from bytes[start, end). */
export function readBE(bytes, start = 0, end = bytes.length) {
  let v = 0n;
  let i = start;
  // Accumulate up to 6 bytes at a time as a Number to limit BigInt operations.
  while (i < end) {
    const n = Math.min(6, end - i);
    let chunk = 0;
    for (let k = 0; k < n; k++) chunk = chunk * 256 + bytes[i + k];
    v = (v << BigInt(8 * n)) | BigInt(chunk);
    i += n;
  }
  return v;
}

/** Little-endian integer from bytes[start, end). */
export function readLE(bytes, start = 0, end = bytes.length) {
  let v = 0n;
  for (let i = end - 1; i >= start; ) {
    const n = Math.min(6, i - start + 1);
    let chunk = 0;
    for (let k = 0; k < n; k++) chunk = chunk * 256 + bytes[i - k];
    v = (v << BigInt(8 * n)) | BigInt(chunk);
    i -= n;
  }
  return v;
}

export function writeBE(v, len) {
  const out = new Uint8Array(len);
  for (let i = len - 1; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

export function writeLE(v, len) {
  return writeBE(v, len).reverse();
}

/** Number of bytes needed to hold v (at least 1). */
export function byteLength(v) {
  let n = 1;
  while (v >= 256n) {
    v >>= 8n;
    n++;
  }
  return n;
}

const leadingOnes = (b) => {
  let n = 0;
  while (n < 8 && b & (0x80 >> n)) n++;
  return n;
};

// ---------------------------------------------------------------------------
// bijou64: 0–247 literal; 248+k is a tag for k+1 big-endian payload bytes, offset so that every
// length starts where the previous one ended.

const BIJOU_OFFSET = [0n, 248n];
for (let n = 2; n <= 8; n++) BIJOU_OFFSET[n] = BIJOU_OFFSET[n - 1] + (1n << BigInt(8 * (n - 1)));

const bijou64 = {
  id: "bijou64",
  name: "bijou64",
  description: "0–247 literal, 248–255 tag for 1–8 big-endian bytes, offset per length (bijective)",
  url: "https://www.inkandswitch.com/tangents/bijou64/",
  hasStrictMode: false,
  lengths: range(1, 9),
  maxValue: U64_MAX,
  decode(b) {
    const b0 = b[0];
    if (b0 < 248) return b.length === 1 ? BigInt(b0) : null;
    const n = b0 - 247;
    if (b.length !== n + 1) return null;
    const v = readBE(b, 1) + BIJOU_OFFSET[n];
    return v > U64_MAX ? null : v;
  },
  encode(v) {
    if (v < 0n || v > U64_MAX) return null;
    if (v < 248n) return Uint8Array.of(Number(v));
    for (let n = 1; n <= 8; n++) {
      if (v < BIJOU_OFFSET[n] + (1n << BigInt(8 * n))) {
        return Uint8Array.of(247 + n, ...writeBE(v - BIJOU_OFFSET[n], n));
      }
    }
    return null;
  },
  lead: (b) => (b < 248 ? [1] : [b - 246]),
  variants(v) {
    const b = this.encode(v);
    return b ? [b] : [];
  },
};

// ---------------------------------------------------------------------------
// VARU64: like bijou64 but without offsets; the spec requires canonical decoders to reject
// encodings longer than necessary.

const varu64 = {
  id: "varu64",
  name: "VARU64",
  description: "0–247 literal, 248–255 tag for 1–8 big-endian bytes, no offset (strict: shortest form only)",
  url: "https://github.com/AljoschaMeyer/varu64",
  hasStrictMode: true,
  lengths: range(1, 9),
  maxValue: U64_MAX,
  decode(b, strict) {
    const b0 = b[0];
    if (b0 < 248) return b.length === 1 ? BigInt(b0) : null;
    const n = b0 - 247;
    if (b.length !== n + 1) return null;
    const v = readBE(b, 1);
    if (strict && v < (n === 1 ? 248n : 1n << BigInt(8 * (n - 1)))) return null;
    return v;
  },
  encode(v) {
    if (v < 0n || v > U64_MAX) return null;
    if (v < 248n) return Uint8Array.of(Number(v));
    const n = byteLength(v);
    return Uint8Array.of(247 + n, ...writeBE(v, n));
  },
  lead: (b) => (b < 248 ? [1] : [b - 246]),
  variants(v, strict) {
    const c = this.encode(v);
    if (!c || strict) return c ? [c] : [];
    const out = [c];
    const n0 = byteLength(v);
    for (let n = v < 248n ? n0 : n0 + 1; n <= 8; n++) out.push(Uint8Array.of(247 + n, ...writeBE(v, n)));
    return out;
  },
};

// ---------------------------------------------------------------------------
// Unsigned LEB128 (u64): 7-bit groups, least significant first, high bit = "more bytes follow".
// Common decoders accept overlong forms (trailing 0x80 … 0x00 groups) up to 10 bytes.

function leb128Body(b) {
  const L = b.length;
  if (L > 10) return null;
  for (let i = 0; i < L - 1; i++) if (!(b[i] & 0x80)) return null;
  if (b[L - 1] & 0x80) return null;
  return L;
}

const leb128 = {
  id: "leb128",
  littleEndian: true,
  name: "LEB128",
  description: "7-bit groups, little-endian, continuation bit (strict: no trailing zero group)",
  url: "https://en.wikipedia.org/wiki/LEB128",
  hasStrictMode: true,
  lengths: range(1, 10),
  maxValue: U64_MAX,
  decode(b, strict) {
    const L = leb128Body(b);
    if (L === null) return null;
    if (strict && L > 1 && b[L - 1] === 0) return null;
    let v = 0n;
    for (let i = L - 1; i >= 0; i--) v = (v << 7n) | BigInt(b[i] & 0x7f);
    return v > U64_MAX ? null : v;
  },
  encode(v) {
    if (v < 0n || v > U64_MAX) return null;
    const out = [];
    do {
      let byte = Number(v & 0x7fn);
      v >>= 7n;
      if (v) byte |= 0x80;
      out.push(byte);
    } while (v);
    return Uint8Array.from(out);
  },
  lead: (b) => (b < 0x80 ? [1] : range(2, 10)),
  variants(v, strict) {
    const c = this.encode(v);
    if (!c || strict) return c ? [c] : [];
    const out = [c];
    // Pad with zero groups: … 0x80 0x80 0x00.
    for (let L = c.length + 1; L <= 10; L++) {
      const b = new Uint8Array(L).fill(0x80);
      b.set(c);
      b[c.length - 1] |= 0x80;
      b[L - 1] = 0;
      out.push(b);
    }
    return out;
  },
};

// ---------------------------------------------------------------------------
// Git's offset varint (pack ofs-delta): 7-bit groups, most significant first, and each
// continuation adds 1 before shifting, which makes it bijective.

const gitVarint = {
  id: "git",
  name: "Git offset varint",
  description: "7-bit groups, big-endian, continuation bit, +1 per continuation (bijective)",
  url: "https://git-scm.com/docs/pack-format#_original_version_1_pack_idx_files_have_the_following_format",
  hasStrictMode: false,
  lengths: range(1, 10),
  maxValue: U64_MAX,
  decode(b) {
    const L = leb128Body(b);
    if (L === null) return null;
    let v = BigInt(b[0] & 0x7f);
    for (let i = 1; i < L; i++) v = ((v + 1n) << 7n) | BigInt(b[i] & 0x7f);
    return v > U64_MAX ? null : v;
  },
  encode(v) {
    if (v < 0n || v > U64_MAX) return null;
    const out = [Number(v & 0x7fn)];
    while ((v >>= 7n)) {
      v -= 1n;
      out.unshift(0x80 | Number(v & 0x7fn));
    }
    return Uint8Array.from(out);
  },
  lead: (b) => (b < 0x80 ? [1] : range(2, 10)),
  variants(v) {
    const b = this.encode(v);
    return b ? [b] : [];
  },
};

// ---------------------------------------------------------------------------
// vu64 (crate vu64): leading one bits of the first byte give the extra byte count (0xFF: 8),
// remaining first-byte bits are the least significant bits, the rest little-endian.
// Its decoder rejects redundant encodings (Error::RedundantEncode).

const vu64 = {
  id: "vu64",
  littleEndian: true,
  name: "vu64",
  description: "unary length prefix in first byte (like UTF-8), payload little-endian (strict: shortest form)",
  url: "https://docs.rs/vu64",
  hasStrictMode: true,
  lengths: range(1, 9),
  maxValue: U64_MAX,
  decode(b, strict) {
    const b0 = b[0];
    const L = leadingOnes(b0) + 1;
    if (b.length !== L) return null;
    let v;
    if (L === 1) v = BigInt(b0);
    else if (L === 9) v = readLE(b, 1);
    else v = BigInt(b0 & ((1 << (8 - L)) - 1)) | (readLE(b, 1) << BigInt(8 - L));
    if (strict && L > 1 && v < 1n << BigInt(7 * (L - 1))) return null;
    return v;
  },
  encode(v) {
    if (v < 0n || v > U64_MAX) return null;
    let L = 1;
    while (L < 9 && v >= 1n << BigInt(7 * L)) L++;
    return vu64At(v, L);
  },
  lead: (b) => [leadingOnes(b) + 1],
  variants(v, strict) {
    const c = this.encode(v);
    if (!c || strict) return c ? [c] : [];
    return range(c.length, 9).map((L) => vu64At(v, L));
  },
};

/** vu64 sequence of length L for v (v must fit). */
function vu64At(v, L) {
    if (L === 1) return Uint8Array.of(Number(v));
    if (L === 9) return Uint8Array.of(0xff, ...writeLE(v, 8));
    const dataBits = 8 - L;
    const prefix = (0xff << (8 - (L - 1))) & 0xff;
    const first = prefix | Number(v & BigInt((1 << dataBits) - 1));
    return Uint8Array.of(first, ...writeLE(v >> BigInt(dataBits), L - 1));
}

// ---------------------------------------------------------------------------
// vu128 (crate vu128, decode_u64): unary prefix for 1–4 bytes (< 2^28), then 0xF0|(n-1) followed
// by n little-endian bytes. The decoder accepts over-long encodings; 0xF8–0xFF are not valid for u64.

const VU128_MIN = [0n, 0n, 1n << 7n, 1n << 14n, 1n << 21n];

const vu128 = {
  id: "vu128",
  littleEndian: true,
  name: "vu128",
  description: "unary prefix up to 4 bytes, then 0xF0|(n−1) + n little-endian bytes (decode_u64; strict: shortest form)",
  url: "https://docs.rs/vu128",
  hasStrictMode: true,
  lengths: range(1, 9),
  maxValue: U64_MAX,
  decode(b, strict) {
    const b0 = b[0];
    const L0 = leadingOnes(b0) + 1;
    if (L0 <= 4) {
      if (b.length !== L0) return null;
      const v = L0 === 1 ? BigInt(b0) : BigInt(b0 & ((1 << (8 - L0)) - 1)) | (readLE(b, 1) << BigInt(8 - L0));
      if (strict && v < VU128_MIN[L0]) return null;
      return v;
    }
    const n = (b0 & 0x0f) + 1;
    if (n > 8 || b.length !== n + 1) return null;
    const v = readLE(b, 1);
    if (strict && (v < 1n << 28n || (n > 1 && v < 1n << BigInt(8 * (n - 1))))) return null;
    return v;
  },
  encode(v) {
    if (v < 0n || v > U64_MAX) return null;
    for (let L = 1; L <= 4; L++) if (v < 1n << BigInt(7 * L)) return vu64At(v, L); // same as vu64 up to 4 bytes
    const n = byteLength(v);
    return Uint8Array.of(0xf0 | (n - 1), ...writeLE(v, n));
  },
  variants(v, strict) {
    const c = this.encode(v);
    if (!c || strict) return c ? [c] : [];
    const out = [];
    for (let L = 1; L <= 4; L++) if (v < 1n << BigInt(7 * L)) out.push(vu64At(v, L));
    for (let n = byteLength(v); n <= 8; n++) out.push(Uint8Array.of(0xf0 | (n - 1), ...writeLE(v, n)));
    return out;
  },
  lead: (b) => {
    const L0 = leadingOnes(b) + 1;
    if (L0 <= 4) return [L0];
    const n = (b & 0x0f) + 1;
    return n > 8 ? [] : [n + 1];
  },
};

// ---------------------------------------------------------------------------
// UTF-8. Strict: RFC 3629 (≤ 4 bytes, ≤ U+10FFFF, no overlong forms, no surrogates).
// Lenient: RFC 2279's original 31-bit, 6-byte form, accepting overlong forms and surrogates.

const UTF8_MIN = [0, 0, 0x80, 0x800, 0x10000, 0x200000, 0x4000000, 0x80000000];

/** UTF-8-style sequence of length L for code point n (n must fit; overlong allowed). */
function utf8At(n, L) {
  if (L === 1) return Uint8Array.of(n);
  const out = new Uint8Array(L);
  for (let i = L - 1; i > 0; i--) {
    out[i] = 0x80 | (n & 0x3f);
    n = Math.floor(n / 64);
  }
  out[0] = ((0xff00 >> L) & 0xff) | n;
  return out;
}

const utf8 = {
  id: "utf8",
  name: "UTF-8",
  description: "unary prefix, 6/5/4/3 bits in first byte, 6 bits per continuation byte (strict: RFC 3629)",
  url: "https://www.rfc-editor.org/rfc/rfc3629",
  hasStrictMode: true,
  lengths: range(1, 6),
  maxValue: 0x10ffffn,
  maxValueLenient: 0x7fffffffn,
  decode(b, strict) {
    const b0 = b[0];
    if (b0 < 0x80) return b.length === 1 ? BigInt(b0) : null;
    const L = leadingOnes(b0);
    if (L < 2 || L > 6 || b.length !== L || (strict && L > 4)) return null;
    let v = b0 & ((1 << (7 - L)) - 1);
    for (let i = 1; i < L; i++) {
      if ((b[i] & 0xc0) !== 0x80) return null;
      v = v * 64 + (b[i] & 0x3f);
    }
    if (strict && (v < UTF8_MIN[L] || v > 0x10ffff || (v >= 0xd800 && v <= 0xdfff))) return null;
    return BigInt(v);
  },
  encode(v, strict = true) {
    if (v < 0n || v > (strict ? this.maxValue : this.maxValueLenient) || (strict && v >= 0xd800n && v <= 0xdfffn)) return null;
    const n = Number(v);
    return utf8At(n, UTF8_MIN.findLastIndex((min) => n >= min));
  },
  variants(v, strict) {
    if (strict) {
      const c = this.encode(v);
      return c ? [c] : [];
    }
    if (v < 0n || v >= 1n << 31n) return [];
    const n = Number(v);
    const L0 = UTF8_MIN.findLastIndex((min) => n >= min);
    return range(L0, 6).map((L) => utf8At(n, L));
  },
  lead: (b, strict) => {
    if (b < 0x80) return [1];
    const L = leadingOnes(b);
    if (L < 2 || L > 6) return [];
    if (strict && (L > 4 || b === 0xc0 || b === 0xc1 || b > 0xf4)) return [];
    return [L];
  },
};

// ---------------------------------------------------------------------------
// UTF-16 big-endian. Strict: surrogate pairs only. Lenient (WTF-16 / UCS-2 style): lone surrogates
// decode to their own code unit.

const utf16 = {
  id: "utf16",
  name: "UTF-16BE",
  description: "one 16-bit unit, or a surrogate pair for ≥ U+10000 (strict: no lone surrogates)",
  url: "https://www.rfc-editor.org/rfc/rfc2781",
  hasStrictMode: true,
  lengths: [2, 4],
  maxValue: 0x10ffffn,
  decode(b, strict) {
    if (b.length === 2) {
      const u = (b[0] << 8) | b[1];
      if (u >= 0xd800 && u <= 0xdfff && strict) return null;
      return BigInt(u);
    }
    if (b.length === 4) {
      const hi = (b[0] << 8) | b[1];
      const lo = (b[2] << 8) | b[3];
      if (hi < 0xd800 || hi > 0xdbff || lo < 0xdc00 || lo > 0xdfff) return null;
      return BigInt(0x10000 + ((hi - 0xd800) << 10) + (lo - 0xdc00));
    }
    return null;
  },
  encode(v, strict = true) {
    if (v < 0n || v > 0x10ffffn || (strict && v >= 0xd800n && v <= 0xdfffn)) return null;
    const n = Number(v);
    if (n < 0x10000) return Uint8Array.of(n >> 8, n & 0xff);
    const u = n - 0x10000;
    const hi = 0xd800 + (u >> 10);
    const lo = 0xdc00 + (u & 0x3ff);
    return Uint8Array.of(hi >> 8, hi & 0xff, lo >> 8, lo & 0xff);
  },
  variants(v, strict) {
    if (!strict && v >= 0xd800n && v <= 0xdfffn) return [Uint8Array.of(Number(v >> 8n), Number(v & 0xffn))];
    const c = this.encode(v);
    return c ? [c] : [];
  },
  lead: (b, strict) => (b >= 0xd8 && b <= 0xdb ? (strict ? [4] : [2, 4]) : [2]),
};

// ---------------------------------------------------------------------------
// Fixed-width references.

function fixed(id, name, bytes, littleEndian = false) {
  const max = (1n << BigInt(8 * bytes)) - 1n;
  return {
    id,
    name,
    description: `fixed ${bytes} bytes, ${littleEndian ? "little" : "big"}-endian`,
    url: null,
    hasStrictMode: false,
    reference: true,
    littleEndian,
    lengths: [bytes],
    maxValue: max,
    decode: (b) => (b.length !== bytes ? null : littleEndian ? readLE(b) : readBE(b)),
    encode: (v) => (v < 0n || v > max ? null : littleEndian ? writeLE(v, bytes) : writeBE(v, bytes)),
    lead: () => [bytes],
    variants(v) {
      const b = this.encode(v);
      return b ? [b] : [];
    },
  };
}

export const ENCODINGS = [
  bijou64,
  leb128,
  varu64,
  vu64,
  vu128,
  utf8,
  utf16,
  gitVarint,
  fixed("u32be", "u32 BE", 4),
  fixed("u64be", "u64 BE", 8),
  fixed("u64le", "u64 LE", 8, true),
];

export const byId = Object.fromEntries(ENCODINGS.map((e) => [e.id, e]));

/** The largest encodable value of enc in the given decoder mode. */
export const maxValueOf = (enc, strict) => (strict ? enc.maxValue : (enc.maxValueLenient ?? enc.maxValue));

export const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(" ");
