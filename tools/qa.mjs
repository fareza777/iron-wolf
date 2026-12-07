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
