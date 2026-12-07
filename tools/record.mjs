// Deterministic capture: steps the game at a fixed timestep, screenshots each frame, logs SFX events for offline mixing.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.split('=')));
const out = args.out ?? 'tools/capture/run';
const fps = Number(args.fps ?? 30), seconds = Number(args.seconds ?? 60), stage = Number(args.stage ?? 0);
const W = Number(args.w ?? 1920), H = Number(args.h ?? 1080);
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(`${out}/frames`, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new',
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', `--window-size=${W},${H}`, '--autoplay-policy=no-user-gesture-required'],
  defaultViewport: { width: W, height: H },
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto(`http://localhost:5173/?record&qa${args.flags ? '&' + args.flags : ''}`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => typeof window.__frame === 'function' && !document.getElementById('title').classList.contains('hidden'), { timeout: 180000 });
await page.evaluate((st, inv) => {
  window.__start(st);
  if (inv) { const q = window.__qa; const p = q.player; Object.defineProperty(p, 'invulnerable', { get: () => true, set: () => {} }); }
}, stage, args.god !== '0');
const dt = 1 / fps, total = Math.round(seconds * fps);
const events = [];
const t0 = Date.now();
for (let i = 0; i < total; i++) {
  await page.evaluate((dt) => {
    window.__frame(1, dt);
    for (const a of document.getAnimations()) { a.pause(); a.currentTime = (Number(a.currentTime) || 0) + dt * 1000; }
  }, dt);
  await page.screenshot({ path: `${out}/frames/${String(i).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 92 });
  if (args.killBossAt && i === Math.round(Number(args.killBossAt) * fps)) await page.evaluate(() => { const b = window.__qa.mission.boss; if (b) b.damage(99999, b.pos); });
  if (args.hurtBossAt && i === Math.round(Number(args.hurtBossAt) * fps)) await page.evaluate(() => { const b = window.__qa.mission.boss; if (b) b.damage(b.maxHp * 0.55, b.pos); });
  if (i % 30 === 0) {
    events.push(...(await page.evaluate(() => window.__events())));
    const st = await page.evaluate(() => ({ stage: window.__qa.mission.stage, ended: !document.getElementById('end').classList.contains('hidden') }));
    process.stdout.write(`\rframe ${i}/${total} stage ${st.stage} ${((Date.now() - t0) / 1000).toFixed(0)}s   `);
    if (st.ended && args.stopOnEnd !== '0') { console.log('\nmission ended'); break; }
  }
}
events.push(...(await page.evaluate(() => window.__events())));
fs.writeFileSync(`${out}/events.json`, JSON.stringify({ fps, events }));
console.log(`\nframes done, ${events.length} audio events`);
await browser.close();
