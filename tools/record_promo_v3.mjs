// Deterministic 1080p 30fps capture for our 2 final X promo videos (Gameplay + Iteration)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

const W = 1920, H = 1080, FPS = 30, DT = 1 / FPS;

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new',
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', `--window-size=${W},${H}`, '--autoplay-policy=no-user-gesture-required'],
  defaultViewport: { width: W, height: H },
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message));

async function captureRun(name, opts) {
  const out = `tools/capture/${name}`;
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(`${out}/frames`, { recursive: true });
  await page.goto('http://localhost:5173/?record&qa', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof window.__frame === 'function' && !document.getElementById('title').classList.contains('hidden'), { timeout: 120000 });

  await page.evaluate((o) => {
    window.__start(o.stage);
    const q = window.__qa;
    Object.defineProperty(q.player, 'invulnerable', { get: () => true, set: () => {} });
    if (o.weapon) q.player.setPrimaryWeapon(o.weapon, true);
  }, opts);

  // Give startGame's 220ms setTimeout a moment to kick off mission.start
  await new Promise((r) => setTimeout(r, 350));
  if (opts.tp) {
    await page.evaluate((tp) => {
      const q = window.__qa;
      q.player.pos.set(tp[0], q.heightAt(tp[0], tp[1]), tp[1]);
      if (tp[2] !== undefined) q.player.rig.yaw = tp[2];
    }, opts.tp);
  }

  const total = Math.round(opts.seconds * FPS);
  const events = [];
  const t0 = Date.now();
  for (let i = 0; i < total; i++) {
    const sec = i * DT;
    if (opts.onSec) {
      for (const act of opts.onSec) {
        if (i === Math.round(act.at * FPS)) {
          await page.evaluate((a) => {
            const q = window.__qa;
            if (a.weapon) q.player.setPrimaryWeapon(a.weapon, false);
            if (a.hurtBoss && q.mission.boss) q.mission.boss.damage(q.mission.boss.maxHp * a.hurtBoss, q.mission.boss.center(new q.THREE.Vector3()), true, 1.5);
            if (a.staggerBoss && q.mission.boss) q.mission.boss.damage(420, q.mission.boss.center(new q.THREE.Vector3()), true, 2.4);
            if (a.killBoss && q.mission.boss) q.mission.boss.damage(99999, q.mission.boss.center(new q.THREE.Vector3()));
            if (a.tp) { q.player.pos.set(a.tp[0], q.heightAt(a.tp[0], a.tp[1]), a.tp[1]); if (a.tp[2] !== undefined) q.player.rig.yaw = a.tp[2]; }
          }, act);
        }
      }
    }
    await page.evaluate((dt) => {
      window.__frame(1, dt);
      for (const a of document.getAnimations()) { a.pause(); a.currentTime = (Number(a.currentTime) || 0) + dt * 1000; }
    }, DT);
    await page.screenshot({ path: `${out}/frames/${String(i).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 92 });
    if (i % 30 === 0) {
      events.push(...(await page.evaluate(() => window.__events())));
      process.stdout.write(`\r[${name}] ${i}/${total} (${((Date.now() - t0) / 1000).toFixed(0)}s)   `);
    }
  }
  events.push(...(await page.evaluate(() => window.__events())));
  fs.writeFileSync(`${out}/events.json`, JSON.stringify({ fps: FPS, events }));
  console.log(`\n[${name}] done: ${total} frames, ${events.length} sfx events`);
}

// Also capture crisp 1080p UI stills (5-Chapter Select & Hangar) for the Iteration video!
async function captureUI() {
  const out = 'tools/capture/v3_ui';
  fs.mkdirSync(out, { recursive: true });
  await page.goto('http://localhost:5173/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.getElementById('title').classList.contains('hidden'), { timeout: 120000 });
  await new Promise((r) => setTimeout(r, 400));
  await page.screenshot({ path: `${out}/title.jpg`, type: 'jpeg', quality: 94 });
  await page.click('#btn-start');
  await new Promise((r) => setTimeout(r, 300));
  await page.screenshot({ path: `${out}/chapters.jpg`, type: 'jpeg', quality: 94 });
  await page.click('#btn-ch-close');
  await new Promise((r) => setTimeout(r, 200));
  await page.click('#btn-hangar');
  await new Promise((r) => setTimeout(r, 300));
  await page.screenshot({ path: `${out}/hangar.jpg`, type: 'jpeg', quality: 94 });
  console.log('[v3_ui] captured title, chapters, hangar stills');
}

await captureUI();
await captureRun('v3_ch1', {
  stage: 0, seconds: 16, weapon: 'autocannon',
  onSec: [
    { at: 9.0, weapon: 'railrifle' },
    { at: 12.8, weapon: 'flak' },
  ],
});
await captureRun('v3_aquifer', {
  stage: 5, seconds: 11, weapon: 'railrifle',
  tp: [-152, -142, -2.85],
  onSec: [{ at: 6.0, weapon: 'flak' }],
});
await captureRun('v3_citadel', {
  stage: 9, seconds: 21, weapon: 'railrifle',
  tp: [245, -248, Math.PI],
  onSec: [
    { at: 6.5, staggerBoss: true },
    { at: 9.2, hurtBoss: 0.45 },
    { at: 11.5, weapon: 'autocannon' },
    { at: 15.2, killBoss: true },
  ],
});

await browser.close();
console.log('ALL V3 CAPTURES COMPLETE');
