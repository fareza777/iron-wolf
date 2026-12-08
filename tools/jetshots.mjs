// Jump-jet VFX check: node tools/jetshots.mjs [outDir]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const out = process.argv[2] || 'tools/qa-jet';
fs.mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new',
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'], defaultViewport: { width: 1280, height: 720 } });
const page = await browser.newPage();
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await page.goto('http://localhost:5173/?qa=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => !document.getElementById('title').classList.contains('hidden'), { timeout: 120000 });
await page.click('#btn-start'); await sleep(2500); await page.keyboard.press('Space'); await sleep(1500);
await page.evaluate(() => { const q = window.__qa; q.player.invulnerable = true; for (const e of q.mission.enemies) e.damage(1e6, e.pos); });
await page.keyboard.down('Space'); await sleep(700);
await page.screenshot({ path: `${out}/1-chase.jpg`, type: 'jpeg', quality: 90 });
await page.evaluate(() => { const q = window.__qa, T = q.THREE; q.player.rig.cinematic = (cam) => { const p = q.player.pos;
  cam.position.set(p.x + 16, p.y + 2, p.z - 10); cam.lookAt(p.x, p.y + 3, p.z); cam.fov = 50; cam.updateProjectionMatrix(); }; });
await sleep(400);
await page.screenshot({ path: `${out}/2-side.jpg`, type: 'jpeg', quality: 90 });
await page.evaluate(() => { const q = window.__qa; q.player.rig.cinematic = (cam) => { const p = q.player.pos;
  cam.position.set(p.x + 6, p.y - 3, p.z + 12); cam.lookAt(p.x, p.y + 2, p.z); cam.fov = 55; cam.updateProjectionMatrix(); }; });
await sleep(300);
await page.screenshot({ path: `${out}/3-low.jpg`, type: 'jpeg', quality: 90 });
await page.keyboard.up('Space');
console.log('errors', errs.length, errs.slice(0, 3));
await browser.close();
