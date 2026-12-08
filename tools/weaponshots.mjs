// Gameplay screenshots of lock-on and laser against the nearest enemy: node tools/weaponshots.mjs [outDir] [stage]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const out = process.argv[2] || 'tools/qa-weapons';
const stage = Number(process.argv[3] ?? 0);
fs.mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new',
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'], defaultViewport: { width: 1280, height: 720 } });
const page = await browser.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await page.goto('http://localhost:5173/?qa=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => !document.getElementById('title').classList.contains('hidden'), { timeout: 120000 });
await page.click('#btn-start'); await sleep(2500); await page.keyboard.press('Space'); await sleep(1200);
await page.evaluate((st) => { if (st) window.__qa.mission.start(st); window.__qa.player.invulnerable = true; }, stage);
await sleep(stage ? 6000 : 3500);
if (process.env.COCKPIT) { await page.keyboard.press('KeyV'); await sleep(600); await page.screenshot({ path: `${out}/0-cockpit.jpg`, type: 'jpeg', quality: 90 }); }
const aim = () => page.evaluate(() => {
  const q = window.__qa, p = q.player;
  const e = q.mission.enemies.filter((x) => x.alive).sort((a, b) => a.pos.distanceTo(p.pos) - b.pos.distanceTo(p.pos))[0];
  if (!e) return 'none';
  const c = e.center ? e.center(new q.THREE.Vector3()) : e.pos;
  const dx = c.x - p.pos.x, dz = c.z - p.pos.z, dy = c.y - (p.pos.y + p.body.height * 0.95);
  p.rig.yaw = Math.atan2(dx, dz); p.rig.pitch = Math.atan2(dy, Math.hypot(dx, dz)) + 0.03;
  return `${e.label || e.constructor.name} ${Math.round(Math.hypot(dx, dz))}m lock=${p.lockProgress.toFixed(2)}`;
});
for (let i = 0; i < 30; i++) { const s = await aim(); if (i === 4) { console.log('acq', s); await page.screenshot({ path: `${out}/1-acquire.jpg`, type: 'jpeg', quality: 90 }); } await sleep(50); }
console.log('lock', await aim()); await page.screenshot({ path: `${out}/2-locked.jpg`, type: 'jpeg', quality: 90 });
await page.keyboard.press('KeyE');
for (let i = 0; i < 12; i++) { await aim(); await sleep(40); }
await page.screenshot({ path: `${out}/3-laser.jpg`, type: 'jpeg', quality: 90 });
for (let i = 0; i < 6; i++) { await aim(); await sleep(40); }
await page.screenshot({ path: `${out}/4-laser2.jpg`, type: 'jpeg', quality: 90 });
console.log('errors', errs.length, errs.slice(0, 3));
await browser.close();
