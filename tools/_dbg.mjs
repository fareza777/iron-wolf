import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new', args: ['--use-angle=d3d11', '--enable-gpu'], defaultViewport: { width: 640, height: 360 } });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await page.goto('http://localhost:5173/?qa=1' + (process.env.QAFLAGS ? '&' + process.env.QAFLAGS : ''), { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => !document.getElementById('title').classList.contains('hidden'), { timeout: 120000 });
await page.click('#btn-start'); await sleep(2500); await page.keyboard.press('Space'); await sleep(6000);
const st = () => page.evaluate(() => { const q = window.__qa, c = q.g.renderer.camera, p = q.player;
  const f = (v) => [v.x, v.y, v.z].map((n) => n.toFixed(1)).join(',');
  return `cam ${f(c.position)} pl ${f(p.pos)} aim ${f(p.aimPoint)} tilt ${p.body.tilt.position.y.toFixed(2)} pelvis ${p.body.rig.pelvisAdj?.toFixed(2)} fov ${c.fov.toFixed(1)}`; });
if (!process.env.NOJET) await page.keyboard.down('Space');
for (let i = 0; i < 8; i++) { await sleep(100); await page.screenshot({ path: `tools/qa-jet/seq_${i}.jpg`, type: 'jpeg', quality: 70 }); }
await page.keyboard.up('Space');
await browser.close();
