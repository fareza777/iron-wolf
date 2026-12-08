// Fixed-step screenshots of the hot-drop intro (landing + orbit) to check foot contact: node tools/introshots.mjs [outDir]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const out = process.argv[2] || 'tools/qa-intro';
fs.mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new',
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'], defaultViewport: { width: 960, height: 540 } });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto('http://localhost:5173/?record&qa', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => typeof window.__frame === 'function' && !document.getElementById('title').classList.contains('hidden'), { timeout: 180000 });
await page.evaluate(() => window.__start(0));
const fps = 30;
for (let i = 0; i < fps * 10; i++) {
  await page.evaluate((dt) => window.__frame(1, dt), 1 / fps);
  const t = i / fps;
  if (t >= 5.6 && i % 6 === 0) {
    const info = await page.evaluate(() => { const q = window.__qa, p = q.player, b = p.body; const T = q.THREE;
      const l = b.boneWorld('L_Foot', new T.Vector3()), r = b.boneWorld('R_Foot', new T.Vector3());
      return `y=${p.pos.y.toFixed(2)} ground=${q.heightAt(p.pos.x, p.pos.z).toFixed(2)} Lfoot=${(l.y - q.heightAt(l.x, l.z)).toFixed(2)} Rfoot=${(r.y - q.heightAt(r.x, r.z)).toFixed(2)} tiltY=${b.tilt.position.y.toFixed(2)}`; });
    console.log(t.toFixed(1), info);
    await page.screenshot({ path: `${out}/${String(i).padStart(4, '0')}.jpg`, type: 'jpeg', quality: 85 });
  }
}
await browser.close();
