// Headless-ish browser QA: loads the game, runs a scripted scenario, saves screenshots + console errors.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const [, , scenario = 'smoke', outDir = 'tools/qa-out'] = process.argv;
fs.mkdirSync(outDir, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: process.env.HEADFUL ? false : 'new',
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required', '--window-size=1280,720'],
  defaultViewport: { width: 1280, height: 720 },
});
const page = await browser.newPage();
const logs = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) logs.push(`[${m.type()}] ${m.text()}`); });
page.on('response', (r) => { if (r.status() >= 400) logs.push(`[http ${r.status()}] ${r.url()}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
const shot = async (name) => { await page.screenshot({ path: `${outDir}/${name}.jpg`, type: 'jpeg', quality: 80 }); console.log('shot', name); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const qa = (fn, ...args) => page.evaluate(fn, ...args);
await page.goto('http://localhost:5173/?qa=1' + (process.env.QAFLAGS ? '&' + process.env.QAFLAGS : ''), { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => !document.getElementById('title').classList.contains('hidden') || document.getElementById('load-text').textContent.startsWith('FAILED'), { timeout: 120000 });
const fps = async () => qa(() => new Promise((r) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else r((n / ((performance.now() - t0) / 1000)).toFixed(1)); }; requestAnimationFrame(f); }));
console.log('title fps', await fps());
await shot('00-title');
const scenarios = {
  async title() {},
  async smoke() {
    await page.click('#btn-start');
    for (const t of [2, 6, 10, 14, 18]) { await sleep(t === 2 ? 2000 : 4000); await shot(`01-intro-${t}s`); }
    await sleep(4000); await shot('02-gameplay-start');
    console.log('gameplay fps', await fps());
    await page.keyboard.down('KeyW'); await sleep(3000); await shot('03-walking'); await page.keyboard.up('KeyW');
    await page.mouse.move(640, 360); await page.mouse.down(); await sleep(1500); await shot('04-firing'); await page.mouse.up();
    await page.mouse.down({ button: 'right' }); await page.mouse.up({ button: 'right' }); await sleep(1200); await shot('05-missiles');
    await page.keyboard.press('KeyE'); await sleep(400); await shot('06-laser');
    await page.keyboard.down('Space'); await sleep(1500); await shot('07-jets'); await page.keyboard.up('Space');
    await sleep(2500); await shot('08-after');
  },
  async full() {
    await page.click('#btn-start');
    await sleep(6500); await shot('20-sector1-highway');
    console.log('gameplay fps', await fps());
    const killAll = () => qa(() => { const q = window.__qa; q.player.invulnerable = true; for (const e of q.mission.enemies) if (e.alive && e.countsAsHostile && e.tier !== 'boss' && e.tier !== 'ironclad') e.damage(99999, e.pos); });
    const killMajor = () => qa(() => { const q = window.__qa; for (const e of q.mission.enemies) if (e.alive && e.countsAsHostile) e.damage(99999, e.pos); });
    const tp = (x, z) => qa((x, z) => { const q = window.__qa; q.player.pos.set(x, q.heightAt(x, z), z); }, x, z);
    // Sector 1 clear
    for (let i = 0; i < 6; i++) { await sleep(900); await killAll(); }
    await sleep(2200);
    // Sector 2: East Rail Yard Relays
    await tp(95, 68);
    await sleep(2500); await shot('21-sector2-railyard');
    for (let i = 0; i < 5; i++) { await sleep(900); await killAll(); }
    await sleep(2200);
    // Sector 3: Refinery & Ironclad Mini-Boss
    await tp(10, 10);
    await sleep(2500); await shot('22-sector3-refinery');
    for (let i = 0; i < 4; i++) { await sleep(900); await killAll(); }
    await sleep(1800); await shot('23-sector3-ironclad');
    await killMajor();
    await sleep(2500);
    // Sector 4: Scorched Approach
    await tp(18, -110);
    await sleep(2000); await shot('24-sector4-gauntlet');
    for (let i = 0; i < 4; i++) { await sleep(900); await killAll(); }
    await sleep(2200);
    // Sector 5: Warlord Boss
    await tp(22, -168);
    await sleep(5500); await shot('25-sector5-warlord');
    await qa(() => { const b = window.__qa.mission.boss; if (b) b.damage(b.maxHp * 0.55, b.pos); });
    await sleep(2200); await shot('26-warlord-phase2');
    await qa(() => { const b = window.__qa.mission.boss; if (b) b.damage(99999, b.pos); });
    await sleep(11000); await shot('27-end-screen');
    console.log('end visible', await qa(() => !document.getElementById('end').classList.contains('hidden')), await qa(() => document.getElementById('end-stats').innerText));
    // Test Survival mode quick check
    await page.click('#btn-end-menu');
    await sleep(800);
    await page.click('#btn-survival');
    await sleep(2200); await shot('28-survival-wave1');
    // Test Dash + Jump Jets low altitude (verify zero black frame!)
    await page.keyboard.press('KeyQ');
    await page.keyboard.down('Space');
    await sleep(900); await shot('29-dash-jets');
    await page.keyboard.up('Space');
    // Test Emergency Revive end-to-end: kill player -> defeat screen -> click #btn-revive -> verify alive & upright
    await qa(() => { const q = window.__qa; q.player.invulnerable = false; q.player.damage(99999, q.player.pos); });
    await sleep(3200);
    await page.click('#btn-revive');
    await sleep(1200);
    const reviveState = await qa(() => {
      const q = window.__qa;
      return { alive: q.player.alive, armor: q.player.armor, rigEnabled: q.player.body.rig.enabled, endHidden: document.getElementById('end').classList.contains('hidden') };
    });
    console.log('revive check', JSON.stringify(reviveState));
    await shot('30-after-revive');
  },
  async gait() {
    await qa(() => window.__qa.startGame(1));
    await sleep(2500);
    await qa(() => { const q = window.__qa, p = q.player; p.invulnerable = true; q.mission.enemies.forEach((e) => e.damage(99999, e.pos));
      p.rig.cinematic = (cam) => { const side = new q.THREE.Vector3(Math.cos(p.legYaw), 0, -Math.sin(p.legYaw)); cam.position.copy(p.pos).addScaledVector(side, 20).setY(p.pos.y + 5); cam.lookAt(p.pos.x, p.pos.y + 5, p.pos.z); cam.fov = 40; cam.updateProjectionMatrix(); };
      p.controllable = true; q.g.input.enabled = true; p.spawn(-90, 240, Math.PI); p.controllable = true; });
    await page.keyboard.down('KeyW');
    await sleep(1500);
    for (let i = 0; i < 12; i++) { await shot(`30-gait-${String(i).padStart(2, '0')}`); await sleep(120); }
    await page.keyboard.down('ShiftLeft');
    await sleep(1200);
    for (let i = 0; i < 8; i++) { await shot(`31-run-${String(i).padStart(2, '0')}`); await sleep(100); }
    await page.keyboard.up('ShiftLeft');
    await qa(() => { const q = window.__qa, p = q.player; p.rig.cinematic = (cam) => { const f = new q.THREE.Vector3(Math.sin(p.legYaw), 0, Math.cos(p.legYaw)); cam.position.copy(p.pos).addScaledVector(f, 24).setY(p.pos.y + 6); cam.lookAt(p.pos.x, p.pos.y + 6, p.pos.z); }; });
    await sleep(600); await shot('33-front'); await sleep(250); await shot('33-front-b');
    await qa(() => { window.__qa.player.rig.cinematic = null; });
    await sleep(800); await shot('34-gameplay'); await sleep(300); await shot('34-gameplay-b');
    await page.keyboard.up('KeyW');
    await sleep(1500); await shot('32-stop');
  },
  async boss() {
    await qa(() => { window.__qa.startGame(2); });
    await sleep(2500);
    await qa(() => { const q = window.__qa; q.player.pos.set(25, q.player.pos.y, -150); });
    for (let i = 0; i < 6; i++) { await sleep(1500); await shot(`10-boss-${i}`); }
    await sleep(3000); await shot('11-boss-fight');
    console.log('boss fps', await fps());
  },
};
try { await scenarios[scenario](); } catch (e) { logs.push('[qa] ' + e.message); }
fs.writeFileSync(`${outDir}/console.txt`, logs.join('\n'));
console.log('console issues:', logs.length); console.log(logs.slice(0, 25).join('\n'));
await browser.close();
