// Renders the visualization in Chromium and saves screenshots to ./screenshots.
// Usage: pnpm screenshots [name=hash ...]   (default: a fixed set of views)
import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { serve } from "./serve.mjs";

const shots = {
  "function-multiples": "view=function&x=be&order=wire&layout=multiples&decoder=lenient",
  "function-multiples-strict": "view=function&x=be&order=wire&layout=multiples&decoder=strict",
  "function-shortlex": "view=function&x=shortlex&order=wire&layout=multiples&decoder=lenient",
  "function-native": "view=function&x=shortlex&order=native&layout=multiples&decoder=lenient",
  "function-native-dark": "view=function&x=shortlex&order=native&layout=multiples&decoder=lenient&theme=dark",
  "function-overlay": "view=function&x=be&order=wire&layout=overlay&decoder=lenient&enc=bijou64,leb128,varu64,u64be&value=1738",
  "function-linear-2byte": "view=function&x=be&order=wire&scale=linear&layout=multiples&decoder=lenient&range=32768,65536,0,17000&enc=bijou64,leb128,varu64,vu64,vu128,utf8,git,u64le",
  "function-linear-f8": "view=function&x=be&order=wire&scale=linear&layout=multiples&decoder=lenient&range=63488,65536,0,1024&enc=bijou64,leb128,varu64,vu64,vu128,utf8,git,u64le",
  "boundary": "view=function&layout=overlay&decoder=lenient&enc=bijou64,leb128,varu64,u64be&value=247",
  "boundary-dark": "view=function&layout=overlay&decoder=lenient&enc=bijou64,leb128,varu64,u64be&value=247&theme=dark",
  "lengths": "view=lengths&decoder=lenient&value=1738",
  "bytemap": "view=bytemap&decoder=lenient&enc=bijou64,leb128,varu64,vu128&value=300",
  "function-multiples-dark": "view=function&x=be&order=wire&layout=multiples&decoder=lenient&theme=dark",
  "lengths-dark": "view=lengths&decoder=lenient&theme=dark",
  "dataflow": "view=lengths&value=7838",
  "dataflow-wire-lenient-dark": "view=lengths&order=wire&decoder=lenient&value=7838&theme=dark",
};
const args = process.argv.slice(2);
const selected = args.length ? Object.fromEntries(args.map((a) => a.split(/=(.*)/s).slice(0, 2))) : shots;

const server = await serve(0);
const base = `http://127.0.0.1:${server.address().port}/`;
await mkdir("screenshots", { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: 1 });
page.on("console", (m) => m.type() === "error" && console.error("console:", m.text()));
page.on("pageerror", (e) => console.error("pageerror:", e.message));
for (const [name, hash] of Object.entries(selected)) {
  const t = Date.now();
  await page.goto("about:blank");
  await page.goto(`${base}#${hash}`);
  await page.waitForFunction(() => document.querySelector("#chart canvas"));
  await page.screenshot({ path: `screenshots/${name}.png`, fullPage: true });
  console.log(`screenshots/${name}.png (${Date.now() - t} ms)`);
}
await browser.close();
server.close();
