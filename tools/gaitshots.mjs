// Walk/run gait check from a side camera + foot contact metrics: node tools/gaitshots.mjs [outDir]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const out = process.argv[2] || 'tools/qa-gait';
fs.mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new',
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'], defaultViewport: { width: 960, height: 540 } });
const page = await browser.newPage();
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await page.goto('http://localhost:5173/?qa=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => !document.getElementById('title').classList.contains('hidden'), { timeout: 120000 });
await page.click('#btn-start'); await sleep(2500); await page.keyboard.press('Space'); await sleep(1500);
await page.evaluate(() => { const q = window.__qa; q.player.invulnerable = true; for (const e of q.mission.enemies) e.damage(1e6, e.pos);
  const T = q.THREE; q.player.rig.cinematic = (cam) => { const p = q.player.pos, y = q.player.legYaw; const r = new T.Vector3(Math.cos(y), 0, -Math.sin(y));
    cam.position.set(p.x - r.x * 20, p.y + 3.5, p.z - r.z * 20); cam.lookAt(p.x, p.y + 4, p.z); cam.fov = 45; cam.updateProjectionMatrix(); }; });
const probe = () => page.evaluate(() => { const q = window.__qa, b = q.player.body, T = q.THREE; const r = {};
  b.rig.legs.forEach((l, i) => { const f = l.foot.getWorldPosition(new T.Vector3()); r[l.side] = [f.x, f.y - q.heightAt(f.x, f.z), f.z, l.planted && l.swing < 0]; }); return r; });
const run = async (name, keys, n) => {
  for (const k of keys) await page.keyboard.down(k);
  await sleep(1200);
  let prev = await probe(), minH = 9, maxH = -9, slip = 0, stanceN = 0;
  for (let i = 0; i < n; i++) {
    await sleep(60);
    const cur = await probe();
    for (const s of ['L', 'R']) {
      minH = Math.min(minH, cur[s][1]); maxH = Math.max(maxH, cur[s][1]);
      const d = Math.hypot(cur[s][0] - prev[s][0], cur[s][2] - prev[s][2]);
      if (cur[s][3] && prev[s][3]) { slip += d; stanceN++; }
    }
    prev = cur;
    if (i % 3 === 0 && i < 18) await page.screenshot({ path: `${out}/${name}_${String(i).padStart(2, '0')}.jpg`, type: 'jpeg', quality: 82 });
  }
  for (const k of keys) await page.keyboard.up(k);
  console.log(name, `footH min ${minH.toFixed(2)} max ${maxH.toFixed(2)}  avg stance slip/sample ${(slip / Math.max(1, stanceN)).toFixed(3)} m`);
  await sleep(1500);
};
await run('walk', ['KeyW'], 30);
await run('run', ['KeyW', 'ShiftLeft'], 30);
await run('turn', ['KeyA'], 20);
console.log('errors', errs.length, errs.slice(0, 3));
await browser.close();
