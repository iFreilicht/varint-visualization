import { test } from "node:test";
import assert from "node:assert/strict";
import { ENCODINGS, byId, toHex } from "../src/encodings.js";
import { candidates, rng, xOfBytes } from "../src/sampling.js";

test("candidates() inverts xOfBytes() in every x mode", () => {
  const r = rng(7);
  for (const mode of ["be", "shortlex", "native"]) {
    for (const enc of ENCODINGS) {
      for (let i = 0; i < 300; i++) {
        const L = enc.lengths[Math.floor(r() * enc.lengths.length)];
        const b = Uint8Array.from({ length: L }, () => Math.floor(r() * 256));
        const found = candidates(enc, xOfBytes(b, mode, enc), mode).some((c) => toHex(c) === toHex(b));
        assert.ok(found, `${enc.id} ${mode} ${toHex(b)}`);
      }
    }
  }
});

test("native mode reverses bytes of little-endian encodings only", () => {
  const b = Uint8Array.of(1, 2, 3);
  assert.equal(xOfBytes(b, "native", byId.leb128), xOfBytes(Uint8Array.of(3, 2, 1), "shortlex"));
  assert.equal(xOfBytes(b, "native", byId.bijou64), xOfBytes(b, "shortlex"));
  assert.deepEqual(ENCODINGS.filter((e) => e.littleEndian).map((e) => e.id), ["leb128", "vu64", "vu128", "u64le"]);
});

test("native x grows with the value for canonical encodings of little-endian formats", () => {
  for (const id of ["leb128", "vu64", "vu128", "u64le"]) {
    const enc = byId[id];
    let prev = -1n;
    for (let bits = 0; bits < 64; bits++) {
      for (const v of [1n << BigInt(bits), (2n << BigInt(bits)) - 1n]) {
        const x = xOfBytes(enc.encode(v), "native", enc);
        assert.ok(x >= prev, `${id} ${v}`);
        prev = x;
      }
    }
  }
});
