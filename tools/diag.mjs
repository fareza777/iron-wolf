import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new',
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--window-size=1280,720'],
  defaultViewport: { width: 1280, height: 720 },
});
const page = await browser.newPage();
await page.goto('http://localhost:5173/?qa=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => !document.getElementById('title').classList.contains('hidden'), { timeout: 120000 });
const info = await page.evaluate(() => {
  const q = window.__qa;
  const gl = q.g.renderer.gl;
  let meshes = 0, tris = 0, skinned = 0, instanced = 0;
  q.g.scene.traverse((o) => {
    if (o.isInstancedMesh) { instanced++; tris += (o.geometry.index ? o.geometry.index.count / 3 : o.geometry.attributes.position.count / 3) * o.count; }
    else if (o.isSkinnedMesh) { skinned++; tris += o.geometry.index ? o.geometry.index.count / 3 : o.geometry.attributes.position.count / 3; }
    else if (o.isMesh) { meshes++; tris += o.geometry.index ? o.geometry.index.count / 3 : o.geometry.attributes.position.count / 3; }
  });
  const models = {};
  for (const [k, v] of q.g.assets.models) {
    let t = 0;
    v.scene.traverse((o) => { if (o.isMesh) t += o.geometry.index ? o.geometry.index.count / 3 : o.geometry.attributes.position.count / 3; });
    models[k] = { tris: Math.round(t), anims: v.animations.map((a) => `${a.name}(${a.duration.toFixed(1)}s)`) };
  }
  const p = q.player;
  const bones = {};
  p.body.root.updateMatrixWorld(true);
  for (const n of ['Hip', 'Waist', 'Spine01', 'Head', 'L_Thigh', 'L_Calf', 'L_Foot', 'L_ToeBase', 'R_Thigh', 'R_Calf', 'R_Foot', 'L_Upperarm', 'L_Forearm', 'L_Hand', 'R_Upperarm', 'R_Forearm', 'R_Hand']) {
    const b = p.body.bone(n);
    if (b) { const wp = b.getWorldPosition(new q.THREE.Vector3()).sub(p.pos); bones[n] = wp.toArray().map((x) => +x.toFixed(2)); }
  }
  return {
    renderInfo: { calls: gl.info.render.calls, triangles: gl.info.render.triangles, geometries: gl.info.memory.geometries, textures: gl.info.memory.textures },
    sceneTotals: { meshes, skinned, instanced, totalTris: Math.round(tris) },
    models,
    playerBonesLocal: bones,
    playerFacing: { legYaw: p.legYaw, modelRotY: p.body.model.rotation.y },
  };
});
console.log(JSON.stringify(info, null, 2));
await browser.close();
