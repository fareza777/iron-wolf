// Close-up screenshots of placed props for grounding / texture checks: node tools/qa-props.mjs [outDir]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const out = process.argv[2] || 'tools/qa-props/latest';
fs.mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new',
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--window-size=1280,720'],
  defaultViewport: { width: 1280, height: 720 },
});
const page = await browser.newPage();
const errs = [];
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
page.on('pageerror', (e) => errs.push(e.message));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await page.goto('http://localhost:5173/?qa=1' + (process.env.QAFLAGS ? '&' + process.env.QAFLAGS : ''), { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => !document.getElementById('title').classList.contains('hidden'), { timeout: 120000 });
await page.click('#btn-start'); await sleep(3000); await page.keyboard.press('Space'); await sleep(1500);
// [name, x, z, camDist, camAngle(rad), camHeight, lookHeight]
const views = [
  ['ruin_building', -48, 255, 30, 0.6, 6, 6], ['ruin_building_base', 52, 130, 24, 1.9, 2.2, 1.2], ['block_b', 48, 250, 34, -1.1, 3, 8], ['tower_c', -54, 200, 42, 1.15, 4, 16], ['street_level', 0, 215, 30, 0.2, 5, 10], ['overpass', -2, 196, 38, 0.15, 4, 10], ['spire', -122, 18, 125, 1.25, 4, 50], ['tankfarm', 98, -56, 40, -1.9, 8, 5], ['facade_close', 52, 130, 22, 1.5, 6, 8],
  ['factory', -62, 35, 45, 0.3, 8, 8], ['highway', -28, 225, 30, 2.6, 5, 4],
  ['container', -22, 172, 13, 0.8, 3, 1.5], ['tank_wreck', 26, 200, 12, 2.4, 3, 1.5],
  ['mech_wreck', -24, 245, 13, 3.5, 3, 2], ['car_barrier', -12, 200, 12, 0.2, 3, 1],
  ['sandbags', -14, 150, 8, 2.8, 2, 0.6], ['street', 0, 180, 40, 3.14, 7, 3],
];
for (const [n, x, z, d, a, ch, lh] of views) {
  await page.evaluate(({ x, z, d, a, ch, lh }) => {
    const q = window.__qa; const T = q.THREE;
    const cx = x + Math.sin(a) * d, cz = z + Math.cos(a) * d;
    const cy = Math.max(q.heightAt(cx, cz), q.heightAt(x, z)) + ch;
    const look = new T.Vector3(x, q.heightAt(x, z) + lh, z);
    q.player.rig.cinematic = (cam) => { cam.position.set(cx, cy, cz); cam.lookAt(look); cam.fov = 55; cam.updateProjectionMatrix(); };
  }, { x, z, d, a, ch, lh });
  await sleep(900);
  await page.screenshot({ path: `${out}/${n}.jpg`, type: 'jpeg', quality: 90 });
}
console.log('errors:', errs.length, errs.slice(0, 5));
await browser.close();
