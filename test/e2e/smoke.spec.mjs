import { test, expect } from "@playwright/test";

function collectErrors(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  return errors;
}

for (const hash of ["view=function&layout=multiples", "view=function&layout=overlay&x=shortlex&order=wire&decoder=strict", "view=function&layout=multiples&x=be&order=native", "view=lengths&scale=linear", "view=bytemap&decoder=strict"]) {
  test(`renders ${hash} without errors`, async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto(`/#${hash}`);
    await expect(page.locator("#chart canvas").first()).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test("shift-hover shows the decoded value under the cursor", async ({ page }) => {
  await page.goto("/#view=function&x=be&order=wire&scale=linear&layout=overlay&decoder=lenient&enc=bijou64,varu64&range=63488,65536,0,1024");
  await page.keyboard.down("Shift");
  const box = await page.locator("#chart figure").first().boundingBox();
  // x = 0xf840 is 64/2048 of the way across the plot (plot starts 62 px in, ends 14 px before the edge).
  await page.mouse.move(box.x + 62 + ((box.width - 76) * 64.5) / 2048, box.y + 200);
  await expect(page.locator("#tooltip")).toContainText("x = 0xf840");
  await expect(page.locator("#tooltip")).toContainText("f8 40 → 312");
  await expect(page.locator("#tooltip")).toContainText("f8 40 → 64");
});

test("inspector lists canonical encodings", async ({ page }) => {
  await page.goto("/#view=function");
  await page.fill("#inspect", "1738");
  await expect(page.locator("#inspector tbody tr").first()).toContainText("f9 04 d2");
  await page.fill("#inspect", "2^64-1");
  await expect(page.locator("#inspect-v tbody")).toContainText("ff fe fe fe fe fe fe fe 07");
});

test("hover shows a horizontal value cursor, click inspects the value", async ({ page }) => {
  await page.goto("/#view=function&x=be&order=wire&scale=linear&layout=overlay&decoder=lenient&enc=bijou64,varu64&range=0,512,0,512");
  const box = await page.locator("#chart figure").first().boundingBox();
  // Plot spans y 26 … h - 26 - 5 - ... ; pick the vertical middle and read the value from the tooltip.
  await page.mouse.move(box.x + 200, box.y + 150);
  await expect(page.locator("#tooltip")).toContainText("value = ");
  await expect(page.locator("#tooltip")).not.toContainText("x = ");
  const value = (await page.locator("#tooltip .tt-title").innerText()).match(/value = ([\d,]+)/)[1].replace(/,/g, "");
  await page.mouse.click(box.x + 200, box.y + 150);
  await expect(page.locator("#inspect")).toHaveValue(value);
  await expect(page.locator("#inspector tbody tr").first()).toContainText("bijou64");
  await expect.poll(() => page.url()).toContain(`value=${value}`);
});

test("the hover cursor is fully cleared when the device pixel ratio is below 1", async ({ browser }) => {
  const page = await browser.newPage({ deviceScaleFactor: 0.5, viewport: { width: 1400, height: 900 } });
  await page.goto("/#view=function&layout=overlay&enc=bijou64");
  const box = await page.locator("#chart figure").first().boundingBox();
  await page.mouse.move(box.x + 300, box.y + 150);
  await page.mouse.move(box.x + 300, box.y + 250);
  await page.mouse.move(box.x + 300, box.y + 252);
  // Rows of the overlay canvas with any drawn pixel in the right quarter.
  const rows = await page.locator("#chart canvas.overlay").evaluate((c) => {
    const w = c.width;
    const d = c.getContext("2d").getImageData(Math.floor(w * 0.75), 0, Math.floor(w * 0.2), c.height).data;
    const n = [];
    for (let y = 0; y < c.height; y++) for (let x = 0; x < Math.floor(w * 0.2); x++) if (d[(y * Math.floor(w * 0.2) + x) * 4 + 3]) { n.push(y); break; }
    return n;
  });
  // The first pointer position (y = 150 CSS px, row 75 at ratio 0.5) must be gone; the current one stays.
  expect(rows.filter((y) => y < 100)).toEqual([]);
  expect(rows.length).toBeGreaterThan(0);
  await page.close();
});

test("inspector shows value + 1 next to the value, one x column that follows the x mode, and native byte order", async ({ page }) => {
  await page.goto("/#view=function&x=be&order=wire&enc=bijou64,leb128&value=247");
  await expect(page.locator("#inspect-v tbody tr").first()).toContainText("f7");
  await expect(page.locator("#inspect-next tbody tr").first()).toContainText("f8 00");
  await expect(page.locator("#inspect-v thead th")).toHaveCount(5);
  await expect(page.locator("#inspect-v thead th").last()).toHaveText("x (bytes as integer)");
  await page.fill("#inspect", "300");
  // LEB128 300 = ac 02; native shortlex shows it most significant byte first.
  await expect(page.locator("#inspect-v tbody tr").nth(1)).toContainText("ac 02");
  await page.check('input[name="xmode"][value="shortlex"]');
  await expect(page.locator("#inspect-v thead th").last()).toHaveText("x (shortlex index)");
  await page.check('input[name="xorder"][value="native"]');
  await expect(page.locator("#inspect-v tbody tr").nth(1)).toContainText("02 ac");
  await expect(page.locator("#inspect-v tbody tr").first()).toContainText("f8 34");
});

test("inspect buttons and arrow keys step the value; the table counts representations", async ({ page }) => {
  await page.goto("/#view=function&decoder=lenient&enc=bijou64,varu64");
  await page.fill("#inspect", "");
  await page.click("#inspect-inc");
  await expect(page.locator("#inspect")).toHaveValue("0");
  await page.fill("#inspect", "247");
  await page.click("#inspect-inc");
  await expect(page.locator("#inspect")).toHaveValue("248");
  await expect(page.locator("#inspector tbody tr").first()).toContainText("f8 00");
  await page.press("#inspect", "ArrowDown");
  await expect(page.locator("#inspect")).toHaveValue("247");
  await page.fill("#inspect", "0");
  await page.click("#inspect-dec");
  await expect(page.locator("#inspect")).toHaveValue("0");
  // Lenient VARU64 accepts f8 00 … ff … for 0, bijou64 only the single byte.
  const counts = () => page.locator("#inspect-v tbody tr").evaluateAll((rows) => rows.map((r) => r.children[3].textContent));
  expect((await counts())[0]).toBe("1");
  expect(Number((await counts())[1])).toBeGreaterThan(1);
});

test("zoom from … to … sets x to the window, keeps the scale and never allows an empty range", async ({ page }) => {
  await page.goto("/#view=function&x=be&order=wire&scale=linear&layout=overlay&decoder=lenient&enc=bijou64,varu64");
  await page.selectOption("#zoom-from", "1");
  await page.selectOption("#zoom-to", "2");
  // x = 256 … 65535, scale unchanged.
  await expect.poll(() => page.url()).toContain("range=256%2C65536%2C");
  expect(page.url()).toContain("scale=linear");
  expect(await page.locator('#zoom-from option[value="2"]').evaluate((o) => o.disabled)).toBe(true);
  expect(await page.locator('#zoom-to option[value="1"]').evaluate((o) => o.disabled)).toBe(true);
  await page.selectOption("#zoom-from", "0");
  await page.selectOption("#zoom-to", "10");
  await expect.poll(() => page.url()).toContain("range=0%2C");
});

test("zoom selects follow the current range, also after a reload", async ({ page }) => {
  await page.goto("/#view=function&x=be&order=wire&scale=log&layout=overlay&decoder=lenient&enc=bijou64");
  await expect(page.locator("#zoom-from")).toHaveValue("0");
  await expect(page.locator("#zoom-to")).toHaveValue("10");
  await page.selectOption("#zoom-from", "1");
  await page.selectOption("#zoom-to", "3");
  await expect.poll(() => page.url()).toMatch(/range=8\.0[^&]*%2C24\./);
  await page.reload();
  await expect(page.locator("#zoom-from")).toHaveValue("1");
  await expect(page.locator("#zoom-to")).toHaveValue("3");
  await page.goto("/#view=function&x=be&order=wire&scale=log&layout=overlay&decoder=lenient&enc=bijou64&range=3.3,19.5,0,10");
  await page.reload();
  await expect(page.locator("#zoom-from")).toHaveValue("");
  await expect(page.locator("#zoom-to")).toHaveValue("");
  await page.dblclick("#chart canvas >> nth=1");
  await expect(page.locator("#zoom-to")).toHaveValue("10");
});

test("zoom selects keep both ends when only one changes, in every x mode and scale", async ({ page }) => {
  for (const x of ["be", "shortlex"]) {
    for (const scale of ["log", "linear"]) {
      await page.goto("about:blank");
      await page.goto(`/#view=function&x=${x}&scale=${scale}&layout=overlay&enc=bijou64`);
      await page.selectOption("#zoom-from", "2");
      await expect(page.locator("#zoom-from")).toHaveValue("2");
      await expect(page.locator("#zoom-to")).toHaveValue("10");
      await page.selectOption("#zoom-to", "4");
      await expect(page.locator("#zoom-from")).toHaveValue("2");
      await expect(page.locator("#zoom-to")).toHaveValue("4");
    }
  }
  // From a custom range, changing one end keeps the other at the full extent.
  await page.goto("about:blank");
  await page.goto("/#view=function&x=be&order=wire&scale=log&layout=overlay&enc=bijou64&range=3.3,19.5,0,10");
  await page.selectOption("#zoom-to", "3");
  await expect(page.locator("#zoom-from")).toHaveValue("0");
  await expect(page.locator("#zoom-to")).toHaveValue("3");
});

test("dragging pans a zoomed chart across re-renders", async ({ page }) => {
  await page.goto("/#view=function&x=be&order=wire&scale=linear&layout=overlay&decoder=lenient&enc=bijou64&range=1000%2C5000%2C1000%2C5000");
  const range = () => new URL(page.url()).hash.match(/range=([^&]*)/)?.[1];
  const before = range();
  const box = await page.locator("#chart figure").first().boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  for (let i = 1; i <= 5; i++) {
    await page.mouse.move(cx - i * 20, cy, { steps: 2 });
    await page.waitForTimeout(50);
  }
  await page.mouse.up();
  await expect.poll(range).not.toBe(before);
  const after = decodeURIComponent(range()).split(",").map(Number);
  // 100 px to the left moves the window right by a sizeable fraction of its width, not by one frame's worth.
  expect(after[0]).toBeGreaterThan(1000 + 200);
});

test("shift-hover on a pixel covering many x picks an x that decodes in every encoding", async ({ page }) => {
  await page.goto("/#view=function&x=be&order=wire&scale=log&layout=overlay&decoder=lenient&enc=bijou64,leb128,varu64&range=14,16,0,16");
  await page.keyboard.down("Shift");
  const box = await page.locator("#chart figure").first().boundingBox();
  // One pixel covers about 90 x here, most of them invalid in at least one encoding.
  const f = (Math.log2(0xf7f8) - 14) / 2;
  await page.mouse.move(box.x + 62 + (box.width - 76) * f, box.y + 200);
  await expect(page.locator("#tooltip")).toContainText("bijou64");
  await expect(page.locator("#tooltip")).not.toContainText("invalid");
});

test("shift-hover anchors on the function closest to the cursor, so each of two disjoint ones can be reached", async ({ page }) => {
  await page.goto("/#view=function&x=shortlex&order=native&scale=log&layout=overlay&decoder=strict&enc=vu64,git&range=8,24,0,24");
  await page.keyboard.down("Shift");
  const box = await page.locator("#chart figure").first().boundingBox();
  const px = box.x + 62 + ((box.width - 76) * (Math.log2(0xc3a1) - 8)) / 16;
  const valid = { vu64: false, "Git offset varint": false };
  for (let y = 30; y < box.height - 90; y += 4) {
    await page.mouse.move(px, box.y + y);
    const text = await page.locator("#tooltip").innerText();
    for (const name of Object.keys(valid)) if (new RegExp(`${name}\\s+\\S+ \\S+\\s+→ [\\d,]+`).test(text)) valid[name] = true;
  }
  expect(valid).toEqual({ vu64: true, "Git offset varint": true });
});

test("boundary buttons jump to the next and previous length boundary and highlight the rows that change", async ({ page }) => {
  await page.goto("/#view=function&decoder=lenient&enc=bijou64,leb128&value=0");
  await page.click("#inspect-next-boundary");
  await expect(page.locator("#inspect")).toHaveValue("127");
  await expect(page.locator("#inspect-v tbody tr.boundary")).toHaveCount(1);
  await expect(page.locator("#inspect-next tbody tr.boundary")).toHaveText(/LEB128/);
  await page.click("#inspect-next-boundary");
  await expect(page.locator("#inspect")).toHaveValue("247");
  await expect(page.locator("#inspect-v tbody tr.boundary")).toHaveText(/bijou64/);
  await page.click("#inspect-prev-boundary");
  await expect(page.locator("#inspect")).toHaveValue("127");
  await expect(page.locator("#inspect-prev-boundary")).toBeDisabled();
  await page.fill("#inspect", "128");
  await expect(page.locator("#inspect-v tbody tr.boundary")).toHaveCount(0);
});

test("boundary buttons also stop where a value becomes not encodable or out of range", async ({ page }) => {
  await page.goto("/#view=function&decoder=strict&enc=utf16&value=55000");
  await page.click("#inspect-next-boundary");
  await expect(page.locator("#inspect")).toHaveValue(String(0xd7ff));
  await expect(page.locator("#inspect-v tbody tr.boundary")).toHaveCount(1);
  await page.click("#inspect-next-boundary");
  await expect(page.locator("#inspect")).toHaveValue(String(0xdfff));
  await page.click("#inspect-next-boundary");
  await page.click("#inspect-next-boundary");
  await expect(page.locator("#inspect")).toHaveValue(String(0x10ffff));
  await expect(page.locator("#inspect-next-boundary")).toBeDisabled();
});

test("clicking in the encoded length plot inspects the value, dragging does not", async ({ page }) => {
  await page.goto("/#view=lengths&scale=linear&decoder=lenient&enc=bijou64,leb128&range=0,1,0,1000");
  const box = await page.locator("#chart figure").first().boundingBox();
  const plotW = box.width - 132 - 12;
  await page.mouse.move(box.x + 132 + plotW / 2, box.y + 20);
  await expect(page.locator("#tooltip")).toContainText("click to inspect");
  await page.mouse.click(box.x + 132 + plotW / 2, box.y + 20);
  await expect.poll(async () => Number(await page.locator("#inspect").inputValue())).toBeGreaterThan(495);
  expect(Number(await page.locator("#inspect").inputValue())).toBeLessThan(505);
  await expect(page.locator("#inspect-v tbody tr")).toHaveCount(2);
  const before = await page.locator("#inspect").inputValue();
  await page.mouse.move(box.x + 132 + plotW / 4, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 132 + plotW / 4 + 60, box.y + 20, { steps: 4 });
  await page.mouse.up();
  expect(await page.locator("#inspect").inputValue()).toBe(before);
});

test("the decoder mode defaults to canonical and decides whether UTF surrogates are encodable", async ({ page }) => {
  await page.goto("/#view=lengths&enc=utf8,utf16&value=55296");
  await expect(page.locator("input[name=decoder][value=canonical]")).toBeChecked();
  const cell = (row) => page.locator("#inspect-v tbody tr").nth(row).locator("td").first();
  await expect(cell(0)).toHaveText("ed a0 80");
  await page.check("input[name=decoder][value=strict]");
  await expect(cell(0)).toHaveText("not encodable");
  await expect(cell(1)).toHaveText("not encodable");
  expect(page.url()).toContain("decoder=strict");
  await page.check("input[name=decoder][value=lenient]");
  await expect(cell(1)).toHaveText("d8 00");
  // Canonical and lenient both encode it, but only lenient accepts the over-long UTF-8 forms (3 to 6 bytes).
  await expect(page.locator("#inspect-v tbody tr").first().locator("td").nth(2)).toHaveText("4");
  await page.check("input[name=decoder][value=canonical]");
  await expect(page.locator("#inspect-v tbody tr").first().locator("td").nth(2)).toHaveText("1");
});

test("the inspector draws the bit dataflow of every representation, little-endian ones last byte first in native order", async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto("/#view=lengths&value=7838&enc=bijou64,leb128,utf8&decoder=lenient&order=wire");
  const utf8 = page.locator("#dataflow .df", { hasText: "UTF-8" });
  await expect(utf8.locator(".df-variant")).toHaveCount(4); // e1 ba 9e and the 4-, 5- and 6-byte over-long forms
  await expect(utf8.locator(".df-variant").first()).toContainText("7,838 = 0x1e9e");
  await expect(utf8.locator(".df-variant").nth(1)).toContainText("over-long");
  await expect(page.locator("#dataflow .df", { hasText: "bijou64" })).toContainText("values with fewer payload bytes: 248 + 2⁸");
  const leb = page.locator("#dataflow .df", { hasText: "LEB128" }).locator(".df-head").first();
  await expect(leb).toHaveText("9e 3d");
  await page.goto("about:blank");
  await page.goto("/#view=lengths&value=7838&enc=leb128&order=native");
  await expect(page.locator("#dataflow .df-head")).toHaveText("3d 9elast byte first");
  expect(errors).toEqual([]);
});

test("clicking a single-byte value or a valid two-byte sequence in the byte maps inspects it", async ({ page }) => {
  await page.goto("/#view=bytemap&enc=bijou64");
  const [lead, pairs] = [page.locator("#chart .maps canvas").nth(0), page.locator("#chart .maps canvas").nth(1)];
  await lead.click({ position: { x: 22 + 5 * 18 + 9, y: 22 + 9 } }); // first byte 05
  await expect(page.locator("#inspect")).toHaveValue("5");
  await pairs.click({ position: { x: 30 + 0x34, y: 22 + 0xf8 } }); // f8 34
  await expect(page.locator("#inspect")).toHaveValue("300");
  await pairs.click({ position: { x: 30 + 0x34, y: 22 + 0x10 } }); // 10 34 is invalid
  await expect(page.locator("#inspect")).toHaveValue("300");
  await pairs.click({ position: { x: 30 + 0x35, y: 22 + 0xf8 - 3 } }); // 3 px above the 1 px f8 xx stripe snaps to f8 35
  await expect(page.locator("#inspect")).toHaveValue("301");
  await pairs.click({ position: { x: 30 + 0x36, y: 22 + 0xf8 + 0.7 } }); // fractional position inside the stripe
  await expect(page.locator("#inspect")).toHaveValue("302");
});

test("the byte maps view has the byte order switch for the inspector", async ({ page }) => {
  await page.goto("/#view=bytemap&enc=leb128&value=300");
  await expect(page.locator("#dataflow .df-head").first()).toHaveText("02 aclast byte first");
  await page.locator('input[name="xorder"][value="wire"]').check();
  await expect(page.locator("#dataflow .df-head").first()).toHaveText("ac 02");
});

test("the encoded length view has the byte order switch, and switching it keeps the value zoom", async ({ page }) => {
  await page.goto("/#view=lengths&scale=linear&range=0,1,100,400&enc=leb128&value=300");
  await expect(page.locator("#dataflow .df-head").first()).toHaveText("02 aclast byte first");
  await page.locator('input[name="xorder"][value="wire"]').check();
  await expect(page.locator("#dataflow .df-head").first()).toHaveText("ac 02");
  expect(decodeURIComponent(page.url())).toMatch(/range=[^&]*,100,400/);
});

test("the controls stay on screen next to the dataflow on large windows only", async ({ page }) => {
  await page.goto("/#view=lengths&value=7838");
  const utf8 = page.locator("#dataflow .df", { hasText: "UTF-8" });
  await page.locator("#dataflow .df").last().scrollIntoViewIfNeeded(); // u64 LE, far below the controls
  expect(await page.locator("#controls").evaluate((e) => e.getBoundingClientRect().top)).toBe(0);
  await expect(utf8.locator(".df-variant")).toHaveCount(1);
  await page.locator("input[name=decoder][value=lenient]").click({ trial: true }); // actionable: visible and not covered
  await page.locator("input[name=decoder][value=lenient]").check();
  await expect(utf8.locator(".df-variant")).toHaveCount(4);
  await page.setViewportSize({ width: 900, height: 700 });
  await page.locator("#dataflow .df").last().scrollIntoViewIfNeeded();
  expect(await page.locator("#controls").evaluate((e) => e.getBoundingClientRect().bottom)).toBeLessThan(0);
});

test("the page ends with a link to the source of every non-reference encoding", async ({ page }) => {
  await page.goto("/");
  const links = page.locator("#encoding-links-list a");
  await expect(links).toHaveText(["bijou64", "LEB128", "VARU64", "vu64", "vu128", "UTF-8", "UTF-16BE", "Git offset varint"]);
  await expect(links.first()).toHaveAttribute("href", "https://www.inkandswitch.com/tangents/bijou64/");
});
