import { test } from "node:test";
import assert from "node:assert/strict";
import { ENCODINGS, byId, toHex, U64_MAX } from "../src/encodings.js";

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
      const b = enc.encode(v);
      if (b === null) continue;
      assert.ok(enc.lengths.includes(b.length), `${enc.id} length ${b.length}`);
      assert.deepEqual(enc.lead(b[0], true).includes(b.length), true, `${enc.id} lead ${toHex(b)}`);
      assert.equal(enc.decode(b, true), v, `${enc.id} strict ${v}`);
      assert.equal(enc.decode(b, false), v, `${enc.id} lenient ${v}`);
    }
  }
});

test("strict decoding accepts exactly the canonical encodings (all 1- and 2-byte sequences, random longer ones)", () => {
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
      const v = enc.decode(b, true);
      if (v !== null) assert.equal(toHex(enc.encode(v)), toHex(b), `${enc.id} non-canonical ${toHex(b)} accepted`);
      const lenient = enc.decode(b, false);
      if (v !== null) assert.equal(lenient, v);
      if (lenient !== null) assert.ok(enc.lead(b[0], false).includes(b.length), `${enc.id} lead ${toHex(b)}`);
      if (!enc.hasStrictMode) assert.equal(lenient, v, `${enc.id} has no strict mode`);
    }
  }
});

test("lenient decoders accept overlong forms", () => {
  assert.equal(byId.leb128.decode(hex("80 80 00"), false), 0n);
  assert.equal(byId.varu64.decode(hex("f8 00"), false), 0n);
  assert.equal(byId.vu128.decode(hex("f0 05"), false), 5n);
  assert.equal(byId.vu64.decode(hex("80 00"), false), 0n);
  assert.equal(byId.utf8.decode(hex("c0 80"), false), 0n);
  assert.equal(byId.utf16.decode(hex("d8 00"), false), 0xd800n);
  assert.equal(byId.bijou64.decode(hex("f8 00"), false), 248n);
});

test("variants() lists exactly the sequences that decode to a value", () => {
  for (const strict of [true, false]) {
    const seen = new Map(ENCODINGS.map((e) => [e.id, new Set()]));
    for (const enc of ENCODINGS) {
      for (const v of [0n, 1n, 127n, 128n, 247n, 248n, 255n, 256n, 0xd800n, 0xffffn, 1n << 28n, 1n << 31n, U64_MAX]) {
        for (const b of enc.variants(v, strict)) {
          assert.equal(enc.decode(b, strict), v, `${enc.id} variant ${toHex(b)} of ${v}`);
          seen.get(enc.id).add(toHex(b));
        }
      }
    }
    // Every valid 1- and 2-byte sequence must be among its value's variants.
    for (const enc of ENCODINGS) {
      for (let a = 0; a < 256; a++) {
        for (const b of [Uint8Array.of(a), ...Array.from({ length: 256 }, (_, c) => Uint8Array.of(a, c))]) {
          const v = enc.decode(b, strict);
          if (v === null) continue;
          assert.ok(enc.variants(v, strict).some((x) => toHex(x) === toHex(b)), `${enc.id} ${strict} missing ${toHex(b)} for ${v}`);
        }
      }
    }
    // And a few long ones.
    const longs = [["leb128", "80 80 80 80 80 80 80 80 80 00"], ["vu128", "f7 05 00 00 00 00 00 00 00"], ["varu64", "ff 00 00 00 00 00 00 00 05"], ["utf8", "fc 80 80 80 80 80"], ["vu64", "ff 00 00 00 00 00 00 00 00"]];
    for (const [id, h] of longs) {
      const v = byId[id].decode(hex(h), strict);
      if (strict) assert.equal(v, null, `${id} ${h} strict`);
      else assert.ok(byId[id].variants(v, false).some((x) => toHex(x) === h), `${id} ${h}`);
    }
  }
});

test("lenient canonical encoding covers the strict gaps", () => {
  assert.equal(byId.utf8.encode(0xd800n), null);
  assert.equal(toHex(byId.utf8.encode(0xd800n, false)), "ed a0 80");
  assert.equal(byId.utf8.decode(byId.utf8.encode(0xd800n, false), false), 0xd800n);
  assert.equal(toHex(byId.utf8.encode(0x7fffffffn, false)), "fd bf bf bf bf bf");
  assert.equal(byId.utf8.encode(0x80000000n, false), null);
  assert.equal(byId.utf8.encode(0x110000n, true), null);
  assert.equal(byId.utf8.encode(0x110000n, false).length, 4);
  assert.equal(toHex(byId.utf16.encode(0xdc00n, false)), "dc 00");
  assert.equal(byId.utf16.decode(byId.utf16.encode(0xdc00n, false), false), 0xdc00n);
  assert.equal(byId.utf16.encode(0x110000n, false), null);
});
