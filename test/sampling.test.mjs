import { test } from "node:test";
import assert from "node:assert/strict";
import { CANONICAL, ENCODINGS, LENIENT, STRICT, byId, toHex } from "../src/encodings.js";
import { candidates, canonicalValueRange, boundaries, isBoundary, nextBoundary, rng, xOfBytes } from "../src/sampling.js";

const MODES = [];
for (const index of ["be", "shortlex"]) for (const native of [false, true]) MODES.push({ index, native });
const SHORTLEX = { index: "shortlex", native: false };
const NATIVE = { index: "shortlex", native: true };

test("candidates() inverts xOfBytes() in every x mode", () => {
  const r = rng(7);
  for (const mode of MODES) {
    for (const enc of ENCODINGS) {
      for (let i = 0; i < 300; i++) {
        const L = enc.lengths[Math.floor(r() * enc.lengths.length)];
        const b = Uint8Array.from({ length: L }, () => Math.floor(r() * 256));
        const found = candidates(enc, xOfBytes(b, mode, enc), mode).some((c) => toHex(c) === toHex(b));
        assert.ok(found, `${enc.id} ${mode.index} ${mode.native} ${toHex(b)}`);
      }
    }
  }
});

test("native order reverses bytes of little-endian encodings only", () => {
  const b = Uint8Array.of(1, 2, 3);
  assert.equal(xOfBytes(b, NATIVE, byId.leb128), xOfBytes(Uint8Array.of(3, 2, 1), SHORTLEX));
  assert.equal(xOfBytes(b, NATIVE, byId.bijou64), xOfBytes(b, SHORTLEX));
  assert.equal(xOfBytes(b, { index: "be", native: true }, byId.leb128), 0x030201n);
  assert.deepEqual(ENCODINGS.filter((e) => e.littleEndian).map((e) => e.id), ["leb128", "vu64", "vu128", "u64le"]);
});

test("native x grows with the value for canonical encodings of little-endian formats", () => {
  for (const id of ["leb128", "vu64", "vu128", "u64le"]) {
    const enc = byId[id];
    let prev = -1n;
    for (let bits = 0; bits < 64; bits++) {
      for (const v of [1n << BigInt(bits), (2n << BigInt(bits)) - 1n]) {
        const x = xOfBytes(enc.encode(v), NATIVE, enc);
        assert.ok(x >= prev, `${id} ${v}`);
        prev = x;
      }
    }
  }
});

test("canonicalValueRange() matches brute force over small x windows", () => {
  const r = rng(11);
  for (const mode of MODES) {
    for (const enc of ENCODINGS) {
      for (let i = 0; i < 5; i++) {
        const a = BigInt(Math.floor(r() * 70000));
        const b = a + BigInt(Math.floor(r() ** 3 * 20000));
        let min = null;
        let max = null;
        for (let x = a; x <= b; x++) {
          for (const bytes of candidates(enc, x, mode)) {
            const y = enc.decode(bytes, false);
            const canon = y === null ? null : enc.encode(y);
            if (!canon || toHex(canon) !== toHex(bytes)) continue;
            if (min === null || y < min) min = y;
            if (max === null || y > max) max = y;
          }
        }
        const got = canonicalValueRange(enc, mode, a, b);
        assert.deepEqual(got, min === null ? null : [min, max], `${enc.id} ${mode.index} ${mode.native} ${a}..${b}`);
      }
    }
  }
});

test("boundaries() lists exactly the values whose canonical encoding state differs from value + 1", () => {
  for (const enc of ENCODINGS) {
    const found = new Set(boundaries(enc).map(String));
    const expected = new Set();
    const probe = (v) => {
      if (v >= 0n && isBoundary(enc, v)) expected.add(String(v));
    };
    for (let v = 0n; v < 70000n; v++) probe(v);
    for (let k = 1n; k <= 130n; k++) for (const d of [-2n, -1n, 0n, 1n]) probe((1n << k) + d);
    for (const v of expected) assert.ok(found.has(v), `${enc.id} misses ${v}`);
    for (const v of found) assert.ok(isBoundary(enc, BigInt(v)), `${enc.id} lists ${v}`);
  }
});

test("nextBoundary() finds the nearest boundary of the given encodings in both directions", () => {
  const encs = [byId.bijou64, byId.leb128];
  assert.equal(nextBoundary(encs, 0n, 1), 127n);
  assert.equal(nextBoundary(encs, 127n, 1), 247n);
  assert.equal(nextBoundary(encs, 247n, -1), 127n);
  assert.equal(nextBoundary(encs, 127n, -1), null);
  assert.equal(nextBoundary([byId.u64be], 0n, 1), (1n << 64n) - 1n);
  assert.equal(nextBoundary([byId.u64be], (1n << 64n) - 1n, 1), null);
});

test("length boundaries follow the decoder mode", () => {
  // Strict UTF-16 skips the surrogates, the other modes encode them as lone units.
  assert.equal(isBoundary(byId.utf16, 0xd7ffn, STRICT), true);
  assert.equal(isBoundary(byId.utf16, 0xd7ffn, CANONICAL), false);
  assert.deepEqual(boundaries(byId.utf16, STRICT), [0xd7ffn, 0xdfffn, 0xffffn, 0x10ffffn]);
  assert.deepEqual(boundaries(byId.utf16, CANONICAL), [0xffffn, 0x10ffffn]);
  // Without the strict limit UTF-8 has 5- and 6-byte forms.
  assert.deepEqual(boundaries(byId.utf8, STRICT), [0x7fn, 0x7ffn, 0xd7ffn, 0xdfffn, 0xffffn, 0x10ffffn]);
  assert.deepEqual(boundaries(byId.utf8, CANONICAL), [0x7fn, 0x7ffn, 0xffffn, 0x1fffffn, 0x3ffffffn, 0x7fffffffn]);
  assert.deepEqual(boundaries(byId.utf8, LENIENT), [0x7fn, 0x7ffn, 0xffffn, 0x1fffffn, 0x3ffffffn, 0x7fffffffn]);
});
