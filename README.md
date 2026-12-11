# Variable integer encoding visualization

An interactive visualization of variable-length integer (varint) encodings, most importantly [bijou64](https://www.inkandswitch.com/tangents/bijou64/) (downloaded at [./bijou64.pdf](bijou64.pdf)), compared with the other varints from that article, UTF-8, UTF-16 and fixed-width integers.

Every encoding is a function from byte sequences to numbers. The main view plots that function: x is the byte sequence, y is the number it decodes to. A fixed-width big-endian integer is the line y = x; varints show gaps (sequences that are not valid) and, where non-canonical forms are accepted, several x values for the same y.

## Running

```sh
nix develop      # node, pnpm and Playwright's browsers
pnpm install
pnpm start       # http://127.0.0.1:8080/
```

The page is plain ES modules without a build step; any static file server works.

## Views

All views share the encoding selection, the decoder mode and the value inspector (*Inspect a value*: −/+ buttons or ↑/↓ step by one, «/» jump to the previous or next value whose canonical length differs from value + 1 in a selected encoding, and the rows where that holds are highlighted; a table for the value and one for value + 1 sit side by side, or stacked on narrow pages; they list the canonical bytes, their length, how many byte sequences decode to the value in the selected decoder mode, and x for the selected x axis, with the bytes of little-endian encodings reversed in native byte order). Below the tables, the *bit dataflow* draws every byte sequence that decodes to the value (all over-long forms too, with lenient decoders) in every selected encoding: each byte's bits split into fields by role (length or tag, marker such as a continuation bit, payload; hover for what a field means), lines from the payload fields to their place in the payload, the payload regrouped into hex digits, and the offset that bijou64, the Git varint and UTF-16 surrogate pairs add. In native byte order little-endian encodings are drawn last byte first, so their lines do not cross. On windows at least 1000 × 800 px the controls stay at the top while scrolling, so the decoder mode and byte order can be changed while looking at the dataflow. The whole view state is kept in the URL hash, so a link reproduces it.

### Function plot

- **x axis**: *Bytes as integer* reads the byte sequence as one big-endian number. Leading zero bytes vanish, so one x can stand for sequences of several lengths (only fixed-width formats and UTF-16 have those). *Shortlex index* numbers all sequences by length, then lexicographically, so every sequence has its own x; the 1-byte sequences are 0–255, the 2-byte ones 256–65 791, and so on.
- **Byte order**: *Native* (default) reads the bytes of the little-endian encodings (LEB128, vu64, vu128, u64 LE) last to first, so each encoding is ordered by its own most significant byte and its plot stays smooth; the other encodings are unchanged. The x axes then differ per encoding, but the length boundaries line up. *As written* reads every encoding's bytes in the order they are written, which scatters the little-endian encodings.
- **Scale**: log₂(v + 1) on both axes shows the whole range up to 2¹²⁸; linear is for zoomed-in windows (use *Zoom from … to …*).
- **Zoom from … to …**: two selects pick byte-length boundaries, from *0 bytes* to *10 bytes (2^80, max)*; the window covers the sequences of the lengths in between, so it is at least one byte long (in big-endian x, k bytes is 2^(8k); in the shortlex modes it is the first index past all k-byte sequences). The y axis is fitted to the values of the canonical sequences in the window, so over-long forms that decode to small values do not stretch it, and the log/linear scale is kept. The fit covers every selected encoding, so a reference like u64 LE, whose bytes scatter to huge values, can dominate it; untick it to tighten the view. Scrolling and dragging still work afterwards, and the selects always show the current x range (*custom* for an end that is not on a boundary), also after a reload.
- **Decoders**: *Lenient* accepts over-long forms where real decoders do (see [Encodings](#encodings)); *Canonical* (default) accepts only the shortest form, so every value has exactly one sequence, but still every value the format can carry; *Strict* also rejects the values a spec forbids. Canonical and strict differ only for UTF-8 and UTF-16.
- **Small multiples / Overlay**: one panel per encoding, or all in one plot (best with three or fewer encodings).
- The strip under each plot shows which share of the byte sequences at that x is valid.
- **Cursor**: a horizontal line at the value under the pointer; the tooltip lists every byte sequence that decodes to it (per encoding, with the count) and marks them in the plot. Clicking puts the value into *Inspect a value*. Holding Shift switches to a vertical cursor at the byte sequence under the pointer, with what it decodes to.

Plots are sampled, not enumerated: per pixel column the view decodes up to 48 byte sequences, and per pixel row it encodes up to 32 values into every sequence that decodes to them. Ranges with fewer integers than that are enumerated exactly.

### Encoded length

One row per encoding, colored and labeled by the shortest encoded length of each value. This is the continuous version of the article's "Encoded length (bytes) per value" table. *Strict* decoders leave gaps (hatched): UTF-8 and UTF-16 cannot encode the surrogates U+D800–U+DFFF, and both stop at U+10FFFF. *Canonical* and *lenient* decoders accept them, so the gaps close, and UTF-8 reaches 2³¹ − 1 with 5- and 6-byte forms. Hovering lists the canonical bytes of the value under the pointer; clicking puts it into *Inspect a value*. The *Byte order* switch is shown here too (it only affects the inspector); switching it keeps the zoom.

### Byte maps

For each encoding: what each possible first byte announces (a 1-byte value, the start of an n-byte sequence, or invalid), and a map of all 65 536 two-byte sequences colored by the value they decode to. The inspected value is marked: an outline on the first byte of each of its sequences (any length) and a ring on each two-byte sequence. Clicking a single-byte value or a valid two-byte sequence inspects it; in the two-byte map the pointer snaps to the nearest valid sequence within 4 px (marked with a ring), so thin stripes like bijou64's `f8 xx` can be hit. The *Byte order* switch is shown here too, for the inspector; the maps always show bytes in the order they are written.

## Encodings

| Encoding | Structure | Decoder modes |
|---|---|---|
| [bijou64](https://www.inkandswitch.com/tangents/bijou64/) | 0–247 literal; 248–255 tag for 1–8 big-endian bytes, offset so each length starts where the previous ended | bijective, no difference |
| [LEB128](https://en.wikipedia.org/wiki/LEB128) (u64) | 7-bit groups, least significant first, high bit = more bytes follow | lenient accepts trailing zero groups up to 10 bytes |
| [VARU64](https://github.com/AljoschaMeyer/varu64) | like bijou64, without offsets | canonical and strict = the spec's canonical decoder (shortest form only) |
| [vu64](https://docs.rs/vu64) | leading one bits of the first byte = extra byte count, payload little-endian | the crate's decoder is strict, i.e. canonical (`RedundantEncode`); lenient skips that check |
| [vu128](https://docs.rs/vu128) (`decode_u64`) | unary prefix for 1–4 bytes, then `0xF0 \| (n−1)` + n little-endian bytes | the crate's decoder is lenient ("over-long encodings" are accepted); `0xF8`–`0xFF` are invalid for u64 |
| [UTF-8](https://www.rfc-editor.org/rfc/rfc3629) | unary prefix, 6 bits per continuation byte | strict = RFC 3629; canonical = RFC 2279's 6-byte, 31-bit form with surrogates, shortest forms only; lenient = also over-long forms |
| [UTF-16BE](https://www.rfc-editor.org/rfc/rfc2781) | 16-bit units, surrogate pairs above U+FFFF | canonical and lenient accept lone surrogates (WTF-16) |
| [Git offset varint](https://git-scm.com/docs/pack-format) | 7-bit groups, most significant first, +1 per continuation | bijective, no difference |
| u32/u64 BE, u64 LE | fixed width | references |

The decoders and canonical encoders live in [src/encodings.js](src/encodings.js) and are tested against the article's worked example and length table, and exhaustively over all 1- and 2-byte sequences ([test/encodings.test.mjs](test/encodings.test.mjs)).

## What the plots show

- On the full log₂ range every byte length becomes a narrow vertical stripe: a varint uses only a small, contiguous slice of the n-byte sequences (bijou64: those starting with one tag byte).
- With lenient decoders the stripes of LEB128, VARU64, vu64, vu128 and UTF-8 reach down to y = 0: over-long forms map long sequences to small values. Switching to canonical or strict cuts them back to a staircase. bijou64 and the Git varint look the same in both modes because they have no over-long forms.
- Zoomed in linearly (linear scale, *Zoom from 1 byte to 2 bytes*, then zoom further with the mouse), bijou64's `f8 xx` is a straight segment from 248 to 503, while lenient VARU64's `f8 xx` repeats 0–255. Formats with little-endian payloads (LEB128, vu64, vu128, u64 LE) scatter, because the low byte of x is the high part of y.

## Development

```sh
pnpm test          # decoder/encoder unit tests (node:test)
pnpm test:e2e      # Playwright smoke tests in Chromium
pnpm screenshots   # renders a fixed set of views to ./screenshots
pnpm screenshots name='view=lengths&decoder=strict'   # or any URL hash
```
