// Close-up turntable shots of the player mech and the nearest enemy mech: node tools/mechshots.mjs [outDir] [stage]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const out = process.argv[2] || 'tools/qa-mech';
const stage = Number(process.argv[3] ?? 0);
fs.mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new',
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'], defaultViewport: { width: 1280, height: 720 } });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await page.goto('http://localhost:5173/?qa=1' + (process.env.QAFLAGS ? '&' + process.env.QAFLAGS : ''), { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => !document.getElementById('title').classList.contains('hidden'), { timeout: 120000 });
await page.evaluate((st) => window.__qa.startGame(st), stage); await sleep(1500); await page.keyboard.press('Space'); await sleep(2500);
const shot = async (name, target, a, d, h, lh) => {
  await page.evaluate(({ target, a, d, h, lh }) => {
    const q = window.__qa; const T = q.THREE; q.g.timeScale = 0;
    const e = target === 'player' ? q.player : q.mission.enemies.filter((x) => x.alive && x.body).sort((p, r) => p.pos.distanceTo(q.player.pos) - r.pos.distanceTo(q.player.pos))[0];
    if (!e) return;
    const yaw = e.body.root.rotation.y + a;
    const c = new T.Vector3(e.pos.x + Math.sin(yaw) * d, e.pos.y + h, e.pos.z + Math.cos(yaw) * d), l = new T.Vector3(e.pos.x, e.pos.y + lh, e.pos.z);
    q.player.rig.cinematic = (cam) => { cam.position.copy(c); cam.lookAt(l); cam.fov = 40; cam.updateProjectionMatrix(); };
    document.getElementById('hud')?.classList.add('hidden');
  }, { target, a, d, h, lh });
  await sleep(700);
  await page.screenshot({ path: `${out}/${name}.jpg`, type: 'jpeg', quality: 90 });
};
await shot('p_front', 'player', 0.4, 20, 7, 6);
await shot('p_back', 'player', 2.8, 20, 9, 6);
await shot('p_legs', 'player', 0.9, 11, 2.5, 2.5);
await shot('p_torso', 'player', 0.2, 10, 9, 8.5);
await shot('e_front', 'enemy', 0.3, 18, 6, 5);
await shot('e_close', 'enemy', 1.0, 10, 5, 5);
await browser.close();
