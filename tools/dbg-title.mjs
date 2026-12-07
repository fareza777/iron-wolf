import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new', args: ['--use-angle=d3d11','--enable-gpu','--ignore-gpu-blocklist','--window-size=1280,720'], defaultViewport: { width: 1280, height: 720 } });
const page = await browser.newPage();
await page.goto('http://localhost:5173/?qa=1' + (process.env.QAFLAGS ? '&' + process.env.QAFLAGS : ''), { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => !document.getElementById('title').classList.contains('hidden'), { timeout: 120000 });
for (const t of [200, 1500]) { await new Promise(r => setTimeout(r, t)); await page.screenshot({ path: `tools/qa-overhaul/title-${t}.jpg`, type: 'jpeg' });
  console.log(t, JSON.stringify(await page.evaluate(() => { const q = window.__qa, c = q.g.renderer.camera; return { cam: c.position.toArray().map(v=>+v.toFixed(1)), inside: q.g.level.inside(c.position), pos: q.player.pos.toArray().map(v=>+v.toFixed(1)) }; }))); }
await browser.close();
