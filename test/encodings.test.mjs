import { test } from "node:test";
import assert from "node:assert/strict";
import { CANONICAL, LENIENT, STRICT, ENCODINGS, byId, toHex, U64_MAX } from "../src/encodings.js";

const MODES = [LENIENT, CANONICAL, STRICT];
const hex = (s) => Uint8Array.from(s.split(" ").map((h) => parseInt(h, 16)));

test("known vectors", () => {
  const cases = [
    ["bijou64", 1738n, "f9 04 d2"], // article's worked example
    ["bijou64", 248n, "f8 00"],
    ["bijou64", 504n, "f9 00 00"],
    ["bijou64", U64_MAX, "ff fe fe fe fe fe fe fe 07"],
    ["leb128", 624485n, "e5 8e 26"],
    ["varu64", 248n, "f8 f8"],
    ["varu64", 256n, "f9 01 00"],
    ["vu64", 0x0f0fn, "8f 3c"], // vu64 docs example
    ["git", 128n, "80 00"],
    ["git", 16511n, "ff 7f"],
    ["git", 16512n, "80 80 00"],
    ["utf8", 0x20acn, "e2 82 ac"],
    ["utf16", 0x1f600n, "d8 3d de 00"],
    ["vu128", 1n << 28n, "f3 00 00 00 10"],
  ];
  for (const [id, v, bytes] of cases) {
    assert.equal(toHex(byId[id].encode(v)), bytes, `${id} encode ${v}`);
    assert.equal(byId[id].decode(hex(bytes), true), v, `${id} decode ${bytes}`);
  }
});

test("encoded lengths match the article's table", () => {
  const values = [0n, 127n, 128n, 247n, 248n, 255n, 256n, 503n, 504n, 1000n, 16383n, 16384n, 65535n, 65536n, 66039n, 100000n];
  for (let k = 24n; k <= 64n; k += 8n) values.push((1n << k) - 1n);
  const expected = {
    bijou64: [1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 3, 4, 4, 5, 6, 7, 8, 9],
    varu64: [1, 1, 1, 1, 2, 2, 3, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 5, 6, 7, 8, 9],
    vu64: [1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 4, 5, 6, 7, 8, 9],
    vu128: [1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 4, 5, 6, 7, 8, 9],
    leb128: [1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 4, 5, 6, 7, 8, 10],
  };
  for (const [id, lengths] of Object.entries(expected)) {
    assert.deepEqual(values.map((v) => byId[id].encode(v).length), lengths, id);
  }
});

function* sampleValues() {
  for (let v = 0n; v < 70000n; v += 1n) yield v;
  let x = 0x9e3779b97f4a7c15n;
  for (let i = 0; i < 20000; i++) {
    x = (x * 6364136223846793005n + 1442695040888963407n) & U64_MAX;
    yield x >> BigInt(i % 64);
  }
  for (let k = 0n; k <= 64n; k++) for (const d of [-1n, 0n, 1n]) yield (1n << k) + d;
}

test("encode/decode round trip", () => {
  for (const enc of ENCODINGS) {
    for (const v of sampleValues()) {
      if (v < 0n) continue;
      for (const mode of MODES) {
        const b = enc.encode(v, mode);
        if (b === null) continue;
        assert.ok(enc.lengths.includes(b.length), `${enc.id} length ${b.length}`);
        // A sequence encoded for a decoder mode is accepted by it and by every more lenient one.
        for (let m = LENIENT; m <= mode; m++) {
          assert.deepEqual(enc.lead(b[0], m).includes(b.length), true, `${enc.id} lead ${toHex(b)}`);
          assert.equal(enc.decode(b, m), v, `${enc.id} mode ${m} ${v}`);
        }
      }
    }
  }
});

test("canonical and strict decoding accept exactly the shortest encodings (modes nest: strict ⊆ canonical ⊆ lenient; all 1- and 2-byte sequences, random longer ones)", () => {
  const seqs = [];
  for (let a = 0; a < 256; a++) {
    seqs.push(Uint8Array.of(a));
    for (let b = 0; b < 256; b++) seqs.push(Uint8Array.of(a, b));
  }
  let s = 1;
  const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) >>> 16) & 0xff;
  for (let i = 0; i < 200000; i++) {
    const len = 3 + (i % 14);
    const b = new Uint8Array(len);
    b[0] = 0x80 + (rnd() & 0x7f); // prefer lead bytes of long forms
    for (let k = 1; k < len; k++) b[k] = rnd();
    seqs.push(b);
  }
  for (const enc of ENCODINGS) {
    for (const b of seqs) {
      const [lenient, canonical, strict] = MODES.map((m) => enc.decode(b, m));
      for (const m of [CANONICAL, STRICT]) {
        const v = enc.decode(b, m);
        if (v !== null) assert.equal(toHex(enc.encode(v, m)), toHex(b), `${enc.id} mode ${m}: non-canonical ${toHex(b)} accepted`);
      }
      if (strict !== null) assert.equal(canonical, strict);
      if (canonical !== null) assert.equal(lenient, canonical);
      for (const m of MODES) if (enc.decode(b, m) !== null) assert.ok(enc.lead(b[0], m).includes(b.length), `${enc.id} lead ${toHex(b)}`);
      if (!enc.hasStrictMode) assert.deepEqual([lenient, canonical], [strict, strict], `${enc.id} has no decoder modes`);
    }
  }
});

test("lenient decoders accept overlong forms", () => {
  assert.equal(byId.leb128.decode(hex("80 80 00"), false), 0n);
  assert.equal(byId.varu64.decode(hex("f8 00"), false), 0n);
  assert.equal(byId.vu128.decode(hex("f0 05"), false), 5n);
  assert.equal(byId.vu64.decode(hex("80 00"), false), 0n);
  assert.equal(byId.utf8.decode(hex("c0 80"), false), 0n);
  assert.equal(byId.utf16.decode(hex("d8 00"), LENIENT), 0xd800n);
  assert.equal(byId.bijou64.decode(hex("f8 00"), false), 248n);
});

test("variants() lists exactly the sequences that decode to a value", () => {
  for (const mode of MODES) {
    const seen = new Map(ENCODINGS.map((e) => [e.id, new Set()]));
    for (const enc of ENCODINGS) {
      for (const v of [0n, 1n, 127n, 128n, 247n, 248n, 255n, 256n, 0xd800n, 0xffffn, 1n << 28n, 1n << 31n, U64_MAX]) {
        for (const b of enc.variants(v, mode)) {
          assert.equal(enc.decode(b, mode), v, `${enc.id} variant ${toHex(b)} of ${v}`);
          seen.get(enc.id).add(toHex(b));
        }
      }
    }
    // Every valid 1- and 2-byte sequence must be among its value's variants.
    for (const enc of ENCODINGS) {
      for (let a = 0; a < 256; a++) {
        for (const b of [Uint8Array.of(a), ...Array.from({ length: 256 }, (_, c) => Uint8Array.of(a, c))]) {
          const v = enc.decode(b, mode);
          if (v === null) continue;
          assert.ok(enc.variants(v, mode).some((x) => toHex(x) === toHex(b)), `${enc.id} ${mode} missing ${toHex(b)} for ${v}`);
        }
      }
    }
    // And a few long ones.
    const longs = [["leb128", "80 80 80 80 80 80 80 80 80 00"], ["vu128", "f7 05 00 00 00 00 00 00 00"], ["varu64", "ff 00 00 00 00 00 00 00 05"], ["utf8", "fc 80 80 80 80 80"], ["vu64", "ff 00 00 00 00 00 00 00 00"]];
    for (const [id, h] of longs) {
      const v = byId[id].decode(hex(h), mode);
      if (mode >= CANONICAL) assert.equal(v, null, `${id} ${h} mode ${mode}`);
      else assert.ok(byId[id].variants(v, LENIENT).some((x) => toHex(x) === h), `${id} ${h}`);
    }
  }
});

test("the canonical decoder mode accepts the values strict forbids, once", () => {
  assert.equal(byId.utf8.encode(0xd800n), null);
  for (const mode of [LENIENT, CANONICAL]) assert.equal(toHex(byId.utf8.encode(0xd800n, mode)), "ed a0 80");
  assert.equal(byId.utf8.decode(hex("ed a0 80"), CANONICAL), 0xd800n);
  assert.equal(byId.utf8.decode(hex("ed a0 80"), STRICT), null);
  assert.equal(byId.utf8.decode(hex("c0 80"), CANONICAL), null);
  assert.equal(toHex(byId.utf8.encode(0x7fffffffn, CANONICAL)), "fd bf bf bf bf bf");
  assert.equal(byId.utf8.decode(hex("fd bf bf bf bf bf"), CANONICAL), 0x7fffffffn);
  assert.equal(byId.utf8.encode(0x80000000n, CANONICAL), null);
  assert.equal(byId.utf8.encode(0x110000n, STRICT), null);
  assert.equal(byId.utf8.encode(0x110000n, CANONICAL).length, 4);
  assert.deepEqual(byId.utf8.variants(0xd800n, CANONICAL).map(toHex), ["ed a0 80"]);
  assert.equal(toHex(byId.utf16.encode(0xdc00n, CANONICAL)), "dc 00");
  assert.equal(byId.utf16.decode(hex("dc 00"), CANONICAL), 0xdc00n);
  assert.equal(byId.utf16.decode(hex("dc 00"), STRICT), null);
  assert.equal(byId.utf16.encode(0x110000n, CANONICAL), null);
});

/** Checks enc.explain(b) against the bytes and decode(b, LENIENT); returns an error message or null. */
function explainError(enc, b) {
  const { fields, offset } = enc.explain(b);
  for (let i = 0; i < b.length; i++) {
    const own = fields.filter((f) => f.byte === i);
    if (own.reduce((n, f) => n + f.len, 0) !== 8) return `byte ${i} fields do not cover 8 bits`;
    let bits = 0;
    for (const f of own) bits = (bits << f.len) | f.bits;
    if (bits !== b[i]) return `byte ${i} field bits ${bits} != ${b[i]}`;
  }
  const payload = fields.filter((f) => f.role === "payload").sort((p, q) => p.rank - q.rank);
  if (payload.some((f, i) => f.rank !== i)) return "payload ranks are not 0 … n-1";
  const v = payload.reduce((v, f) => (v << BigInt(f.len)) | BigInt(f.bits), 0n) + (offset?.value ?? 0n);
  return v === enc.decode(b, LENIENT) ? null : `payload + offset = ${v}, decode = ${enc.decode(b, LENIENT)}`;
}

test("explain() describes how every sequence decodes (all 1- and 2-byte sequences, all variants of sample values)", () => {
  for (const enc of ENCODINGS) {
    for (let a = 0; a < 256; a++) {
      for (const b of [Uint8Array.of(a), ...Array.from({ length: 256 }, (_, c) => Uint8Array.of(a, c))]) {
        if (enc.decode(b, LENIENT) === null) continue;
        const err = explainError(enc, b);
        assert.equal(err, null, `${enc.id} ${toHex(b)}: ${err}`);
      }
    }
    let n = 0;
    for (const v of sampleValues()) {
      if (n++ % 7) continue;
      for (const b of enc.variants(v, LENIENT)) {
        const err = explainError(enc, b);
        assert.equal(err, null, `${enc.id} ${toHex(b)}: ${err}`);
      }
    }
  }
});
