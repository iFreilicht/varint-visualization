import { test, expect } from "@playwright/test";

function collectErrors(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  return errors;
}

for (const hash of ["view=function&layout=multiples", "view=function&layout=overlay&x=shortlex&strict=1", "view=function&layout=multiples&x=native", "view=lengths&scale=linear", "view=bytemap&strict=1"]) {
  test(`renders ${hash} without errors`, async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto(`/#${hash}`);
    await expect(page.locator("#chart canvas").first()).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test("hover shows the decoded value under the cursor", async ({ page }) => {
  await page.goto("/#view=function&x=be&scale=linear&layout=overlay&strict=0&enc=bijou64,varu64&range=63488,65536,0,1024");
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
  await expect(page.locator("#inspector tbody")).toContainText("ff fe fe fe fe fe fe fe 07");
});
