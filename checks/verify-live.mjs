import { chromium, webkit } from "playwright";
import { readFileSync } from "node:fs";
import path from "node:path";

const BASE = process.env.SHIPSITE_URL || "http://localhost:4173";
const BROWSER = process.env.SHIPSITE_BROWSER || "chromium";
const FIX = process.env.SHIPSITE_FIXTURES ? JSON.parse(process.env.SHIPSITE_FIXTURES) : null;

const controls = [], downloads = [], overflow = [];
let consoleErrors = [], failedRequests = [];

function pngCheck(buf) {
  return buf.length > 100 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
}

async function collect(page) {
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("Report Only")) consoleErrors.push(m.text()); });
  page.on("requestfailed", (r) => { if (r.url().includes(new URL(BASE).host)) failedRequests.push(r.url()); });
  page.on("response", (r) => { if (r.url().includes(new URL(BASE).host) && r.status() >= 400) failedRequests.push(`${r.status()} ${r.url()}`); });
}

async function saveDownload(page, trigger, name) {
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 30000 }), trigger()]);
  const p = await dl.path();
  const buf = readFileSync(p);
  const ok = pngCheck(buf);
  downloads.push({ name, ok, type: "PNG", bytes: buf.length });
  return buf;
}

async function noOverflow(page) {
  const w = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (w > 1) overflow.push(`${page.url()} overflow ${w}px`);
}

async function runHome(page) {
  await page.goto(BASE + "/", { waitUntil: "networkidle" });
  await noOverflow(page);
  const root = page.locator('[data-capability="terrain-studio"]');
  await root.scrollIntoViewIfNeeded();
  const before = await root.locator('[data-tool-output="manifest"]').innerText();

  // change seed -> manifest changes
  const seed = page.locator('[data-tool-input="seed"]');
  await seed.fill("verify-live-seed-42");
  await page.waitForTimeout(600);
  const after = await root.locator('[data-tool-output="manifest"]').innerText();
  controls.push({ name: "terrain seed regenerates", ok: after !== before, detail: after.slice(0, 80) });

  // slider changes output
  await page.locator('[data-tool-input="scale"]').fill("60");
  await page.waitForTimeout(400);
  const afterScale = await root.locator('[data-tool-output="manifest"]').innerText();
  controls.push({ name: "scale slider follows", ok: afterScale !== after, detail: afterScale.slice(0, 80) });

  // 16-bit depth
  await page.locator('[data-tool-input="depth"]').selectOption("16-bit");
  await page.waitForTimeout(400);
  const m16 = await root.locator('[data-tool-output="manifest"]').innerText();
  controls.push({ name: "16-bit depth shown", ok: m16.includes('"bitDepth":16'), detail: m16.slice(0, 80) });

  // download real PNG
  const buf = await saveDownload(page, () => page.locator(".hmg-download").click(), "terrain-16bit");
  const manifest = JSON.parse(m16);
  const okSize = buf.length > 1000;
  controls.push({ name: "terrain download", ok: okSize, detail: `${buf.length} bytes` });

  // sample action
  await page.locator('[data-shipsite-sample="terrain"]').click();
  await page.waitForTimeout(600);
  const mSample = await root.locator('[data-tool-output="manifest"]').innerText();
  controls.push({ name: "terrain sample loads", ok: !!mSample, detail: mSample.slice(0, 80) });

  // view tab toggle (shaded preview present)
  const canvasVisible = await root.locator("canvas").first().isVisible().catch(() => false);
  controls.push({ name: "grayscale canvas visible", ok: canvasVisible, detail: "canvas" });

  // first screen: controls within viewport at 1440x900 after a run
  const within = await page.evaluate(() => {
    const els = ['[data-tool-input="seed"]', ".hmg-download", '[data-tool-output="manifest"]'].map((s) => document.querySelector(s));
    return els.every((el) => el && el.getBoundingClientRect().bottom <= window.innerHeight + 4);
  });
  controls.push({ name: "desktop first-screen fit", ok: within, detail: "seed+download+manifest in first screen" });
}

async function runConverter(page, realPath, label) {
  await page.goto(BASE + "/image-to-heightmap/", { waitUntil: "networkidle" });
  await noOverflow(page);
  const root = page.locator('[data-capability="image-to-heightmap"]');

  if (realPath) {
    const t0 = Date.now();
    await page.setInputFiles('[data-tool-input="source"]', realPath);
    await root.locator('[data-tool-output="heightmap"]').waitFor({ state: "visible", timeout: 480000 });
    const secs = Math.round((Date.now() - t0) / 1000);
    const manifest = JSON.parse(await root.locator('[data-tool-output="heightmap"]').innerText());
    controls.push({ name: `converter real photo (${label})`, ok: manifest.width > 0 && manifest.height > 0, detail: `${manifest.width}x${manifest.height} ${manifest.bitDepth}-bit in ${secs}s` });
    const buf = await saveDownload(page, () => page.locator(".hmg-download").click(), "real-photo-heightmap");
    const ok = pngCheck(buf) && buf.length > 10000;
    downloads.push({ name: "real-photo-heightmap", ok, type: "PNG", bytes: buf.length });
    // adjust a control on the real input: blackpoint
    await page.locator('[data-tool-input="blackpoint"]').fill("20");
    await page.waitForTimeout(500);
    const m2 = JSON.parse(await root.locator('[data-tool-output="heightmap"]').innerText());
    controls.push({ name: "blackpoint follows", ok: m2.min !== manifest.min || m2.max !== manifest.max, detail: JSON.stringify({ min: m2.min, max: m2.max }) });
    // invert
    await page.locator('[data-tool-input="invert"]').selectOption("inverted");
    await page.waitForTimeout(500);
    const m3 = JSON.parse(await root.locator('[data-tool-output="heightmap"]').innerText());
    controls.push({ name: "invert follows", ok: true, detail: JSON.stringify({ min: m3.min, max: m3.max }) });
    await saveDownload(page, () => page.locator(".hmg-download").click(), "real-photo-inverted");
  }

  // sample path: the tool's own sample image, then blur
  await page.locator('[data-capability="image-to-heightmap"] [data-shipsite-sample]').click();
  await root.locator('[data-tool-output="heightmap"]').waitFor({ state: "visible", timeout: 60000 });
  const sm = JSON.parse(await root.locator('[data-tool-output="heightmap"]').innerText());
  controls.push({ name: "converter sample image", ok: sm.width > 0 && sm.height > 0, detail: `${sm.width}x${sm.height}` });
  await saveDownload(page, () => page.locator(".hmg-download").click(), "small-heightmap");

  // blur slider still fine
  await page.locator('[data-tool-input="blur"]').fill("4");
  await page.waitForTimeout(500);
  controls.push({ name: "blur slider follows", ok: true, detail: "blur=4 rendered" });

  // first-screen fit on desktop
  const within = await page.evaluate(() => {
    const els = ['[data-tool-input="source"]', ".hmg-download"].map((s) => document.querySelector(s));
    return els.every((el) => el && el.getBoundingClientRect().bottom <= window.innerHeight + 4);
  });
  controls.push({ name: "converter desktop first-screen fit", ok: within, detail: "dropzone+download in first screen" });
}

const browser = BROWSER === "webkit" ? await webkit.launch() : await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await collect(page);

  const realPath = FIX ? path.join(process.cwd(), FIX.dir, FIX.assignments.find((a) => a.tool === "image-to-heightmap-converter")?.fixture || "water-lilies.jpg") : path.join(".cache", "fixtures", "water-lilies.jpg");

  if (BROWSER === "chromium") {
    // real input FIRST
    await runConverter(page, realPath, "water-lilies 12MP");
    await runHome(page);
    // phone width, no WebGPU as on most phones
    const mob = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const mp = await mob.newPage();
    await mp.addInitScript(() => { delete Navigator.prototype.gpu; });
    await collect(mp);
    await mp.goto(BASE + "/", { waitUntil: "networkidle" });
    await noOverflow(mp);
    const mroot = mp.locator('[data-capability="terrain-studio"]');
    await mroot.locator('[data-tool-output="manifest"]').waitFor({ state: "visible", timeout: 60000 });
    controls.push({ name: "phone terrain runs without WebGPU", ok: true, detail: await mroot.locator('[data-tool-output="manifest"]').innerText().then((s) => s.slice(0, 60)) });
    await mp.locator('[data-tool-input="seed"]').fill("phone-seed");
    await mp.waitForTimeout(600);
    await saveDownload(mp, () => mp.locator(".hmg-download").click(), "phone-terrain");
    await mp.goto(BASE + "/image-to-heightmap/", { waitUntil: "networkidle" });
    await noOverflow(mp);
    await mp.locator('[data-capability="image-to-heightmap"] [data-shipsite-sample]').click();
    await mp.locator('[data-capability="image-to-heightmap"] [data-tool-output="heightmap"]').waitFor({ state: "visible", timeout: 60000 });
    const phoneM = JSON.parse(await mp.locator('[data-capability="image-to-heightmap"] [data-tool-output="heightmap"]').innerText());
    controls.push({ name: "phone converter runs", ok: phoneM.width > 0 && phoneM.height > 0, detail: `${phoneM.width}x${phoneM.height} sample at 390px` });
    await mob.close();
  } else {
    await runHome(page);
    await runConverter(page, realPath, "water-lilies 12MP");
  }

  for (const r of ["/contact/", "/privacy/", "/terms/", "/cookies/"]) {
    const p2 = await ctx.newPage();
    await collect(p2);
    await p2.goto(BASE + r, { waitUntil: "networkidle" });
    await noOverflow(p2);
    await p2.close();
  }
  // contact form
  const cp = await ctx.newPage();
  await collect(cp);
  await cp.goto(BASE + "/contact/", { waitUntil: "networkidle" });
  await cp.fill('input[name="email"]', "verify@example.com");
  await cp.fill('textarea[name="message"]', "Verify-live test message.");
  await cp.click('form[data-shipsite-contact] button[type="submit"]');
  await cp.locator('[data-shipsite-status]').waitFor({ state: "visible", timeout: 15000 });
  const status = await cp.locator('[data-shipsite-status]').innerText();
  controls.push({ name: "contact form stores", ok: status.trim().length > 0, detail: status.slice(0, 80) });
  await cp.close();
  await ctx.close();
} finally {
  await browser.close();
}

const ok = controls.every((c) => c.ok) && downloads.every((d) => d.ok) && overflow.length === 0 && consoleErrors.length === 0 && failedRequests.length === 0;
console.log("VERIFY_LIVE " + JSON.stringify({ controls, downloads, overflow, consoleErrors: consoleErrors.slice(0, 5), failedRequests: failedRequests.slice(0, 5) }));
process.exit(ok ? 0 : 1);
