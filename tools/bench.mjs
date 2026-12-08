import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new',
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--window-size=1280,720'], defaultViewport: { width: 1280, height: 720 } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const variants = process.argv.slice(2);
const res = Object.fromEntries(variants.map((v) => [v, []]));
for (let round = 0; round < 3; round++) for (const v of variants) {
  const page = await browser.newPage();
  await page.goto('http://localhost:5173/?qa=1' + (v !== 'base' ? '&' + v : ''), { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.getElementById('title').classList.contains('hidden'), { timeout: 120000 });
  await page.click('#btn-start'); await sleep(3000); await page.keyboard.press('Space'); await sleep(1500);
  for (const [cx, cz, lx, lz] of [[0, 262, 0, 170], [10, 120, 20, -40]]) {
    await page.evaluate(([cx, cz, lx, lz]) => { const q = window.__qa; const T = q.THREE; q.g.timeScale = 0;
      const p = new T.Vector3(cx, q.heightAt(cx, cz) + 9, cz), l = new T.Vector3(lx, q.heightAt(lx, lz) + 4, lz);
      q.player.rig.cinematic = (cam) => { cam.position.copy(p); cam.lookAt(l); cam.fov = 62; cam.updateProjectionMatrix(); }; }, [cx, cz, lx, lz]);
    await sleep(1200);
    const ms = await page.evaluate(() => new Promise((r) => { const ts = []; let last = performance.now(); const f = () => { const n = performance.now(); ts.push(n - last); last = n; if (ts.length < 240) requestAnimationFrame(f); else { ts.sort((a, b) => a - b); r(ts[120]); } }; requestAnimationFrame(f); }));
    res[v].push(ms);
  }
  await page.close();
}
for (const v of variants) { const a = res[v].slice().sort((x, y) => x - y); console.log(v.padEnd(10), 'median frame ms', a[a.length >> 1].toFixed(1), '| all', a.map((x) => x.toFixed(1)).join(' ')); }
await browser.close();
