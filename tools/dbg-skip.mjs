import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new', args: ['--use-angle=d3d11','--enable-gpu','--ignore-gpu-blocklist','--window-size=1280,720'], defaultViewport: { width: 1280, height: 720 } });
const page = await browser.newPage();
await page.goto('http://localhost:5173/?qa=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => !document.getElementById('title').classList.contains('hidden'), { timeout: 120000 });
await page.click('#btn-start');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
for (const t of [1500, 1700]) {
  await sleep(t);
  if (t === 1700) await page.keyboard.press('Space');
  const s = await page.evaluate(() => { const q = window.__qa, c = q.g.renderer.camera, p = q.player;
    return { cam: c.position.toArray().map(v => +v.toFixed(1)), pos: p.pos.toArray().map(v => +v.toFixed(1)), cine: !!p.rig.cinematic, fade: document.getElementById('fade').style.opacity, inside: q.g.level.inside(c.position), ctrl: p.controllable }; });
  console.log(JSON.stringify(s));
}
for (let i = 0; i < 4; i++) { await sleep(500); console.log(JSON.stringify(await page.evaluate(() => { const q = window.__qa, c = q.g.renderer.camera, p = q.player; return { cam: c.position.toArray().map(v => +v.toFixed(1)), pos: p.pos.toArray().map(v => +v.toFixed(1)), cine: !!p.rig.cinematic, fade: document.getElementById('fade').style.opacity, inside: q.g.level.inside(c.position), cockpit: p.rig.cockpit }; }))); }
await page.screenshot({path:'tools/qa-overhaul/dbg-after.jpg',type:'jpeg'});
console.log(JSON.stringify(await page.evaluate(()=>{const q=window.__qa;const r=q.g.renderer;return {pr:r.gl.getPixelRatio(), passes:r.composer.passes.map(p=>p.name+':'+p.enabled), dir:r.camera.getWorldDirection(new q.THREE.Vector3()).toArray()}})));
await browser.close();
