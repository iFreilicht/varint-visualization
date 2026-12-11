# Agent notes

See [README.md](README.md) for what this is and how to run it.

## Writing style

Be brief. Never add line breaks inside a paragraph. Documents describe the current state; git history tracks changes.

## Infrastructure

Nix (flake) provides node, pnpm and Playwright's browsers; pnpm manages JS dependencies. Run everything inside `nix develop` and don't rely on system packages. `@playwright/test` in `package.json` must match `playwright-driver` in the flake's `nixpkgs-playwright` input.

The page is dependency-free ES modules without a build step: `index.html` loads `src/main.js`. Values are BigInt throughout because x reaches 2¹²⁸.

## Structure

- `src/encodings.js`: per encoding `decode(bytes, strict)`, `encode(value)` (canonical), `variants(value, strict)` (all sequences decoding to value), `lead(firstByte, strict)` (possible lengths), `explain(bytes)` (bit fields by role, payload order and offset). Any new encoding needs all five and must pass `pnpm test`.
- `src/sampling.js`: x modes (big-endian / shortlex / native shortlex, which reverses the bytes of encodings with `littleEndian: true`), axis scales, sampling.
- `src/chart.js`: canvas, colors, ticks, formatting. Colors come from CSS custom properties in `src/style.css` (light and dark).
- `src/views/*.js`: one module per view, each exporting `render(root, state, app)`.
- `src/dataflow.js`: the inspector's bit dataflow diagrams (SVG), drawn from `explain()`.

## Checking changes

Run `pnpm test` and `pnpm test:e2e`, and look at `pnpm screenshots` output (light and dark) before committing UI changes.

## Scroll position

`render()` in `src/main.js` empties the chart and rebuilds everything, which can shrink the page and make some browsers (probably Firefox) jump back up when the user is scrolled down. It restores `scrollX` and `scrollY` at its end. Chromium and WebKit don't show the problem, so no e2e test can catch it. Be careful with anything that clears or rebuilds large parts of the page, keep the restore, and ask the user to check in Firefox.
