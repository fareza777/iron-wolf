import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new',
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--window-size=1920,1080'], defaultViewport: { width: 1920, height: 1080 } });
const page = await browser.newPage();
await page.goto('http://localhost:5173/?qa=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => !document.getElementById('title').classList.contains('hidden'), { timeout: 120000 });
await page.evaluate(() => window.__qa.startGame(0));
await new Promise((r) => setTimeout(r, 26000));
await page.evaluate(() => { window.__qa.player.invulnerable = true; });
await page.keyboard.down('KeyW'); await page.mouse.down();
const frames = await page.evaluate(() => new Promise((r) => { const ts = []; let last = performance.now(); const f = () => { const n = performance.now(); ts.push(n - last); last = n; if (ts.length < 240) requestAnimationFrame(f); else r(ts); }; requestAnimationFrame(f); }));
const s = [...frames].sort((a, b) => a - b);
console.log('frame ms avg', (frames.reduce((a, b) => a + b) / frames.length).toFixed(1), 'p50', s[120].toFixed(1), 'p95', s[228].toFixed(1), 'max', s[239].toFixed(1));
const cdp = await page.createCDPSession();
await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); await cdp.send('Profiler.start');
await new Promise((r) => setTimeout(r, 5000));
const { profile } = await cdp.send('Profiler.stop');
const self = new Map(); const byId = new Map(profile.nodes.map((n) => [n.id, n]));
const dt = {}; profile.samples.forEach((id, i) => { dt[id] = (dt[id] || 0) + (profile.timeDeltas[i] || 0); });
for (const n of profile.nodes) { const k = `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber}`; self.set(k, (self.get(k) || 0) + (dt[n.id] || 0)); }
const total = [...self.values()].reduce((a, b) => a + b, 0);
console.log([...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => `${(v / total * 100).toFixed(1)}%  ${k}`).join('\n'));
await page.keyboard.up('KeyW'); await page.mouse.up();
await browser.close();
