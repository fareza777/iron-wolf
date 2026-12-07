import * as THREE from 'three';
import { heightAt, normalAt, roadMask, CRATERS } from './terrain';
import { rng, fbm } from '../core/noise';
import type { Level } from './level';

function grassTexture() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const ctx = c.getContext('2d')!;
  const R = rng(7);
  for (let i = 0; i < 38; i++) {
    const x = 10 + R() * 108, h = 50 + R() * 75, lean = (R() - 0.5) * 30;
    const g = ctx.createLinearGradient(0, 128, 0, 128 - h);
    const tone = 120 + R() * 60;
    g.addColorStop(0, `rgba(${tone * 0.55},${tone * 0.5},${tone * 0.32},1)`);
    g.addColorStop(1, `rgba(${tone * 1.05},${tone * 0.92},${tone * 0.6},1)`);
    ctx.strokeStyle = g; ctx.lineWidth = 1.5 + R() * 2;
    ctx.beginPath(); ctx.moveTo(x, 128); ctx.quadraticCurveTo(x + lean * 0.3, 128 - h * 0.6, x + lean, 128 - h); ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createScatter(level: Level) {
  const group = new THREE.Group();
  const R = rng(99);
  const dummy = new THREE.Object3D();
  const UP = new THREE.Vector3(0, 1, 0);

  // Concrete rubble & rocks, denser near roads, buildings and craters
  const rubbleGeo = new THREE.DodecahedronGeometry(0.5, 0);
  const rubbleMat = new THREE.MeshStandardMaterial({ color: 0x7a7066, roughness: 0.95, metalness: 0, flatShading: true });
  const N = 2600;
  const rubble = new THREE.InstancedMesh(rubbleGeo, rubbleMat, N);
  const col = new THREE.Color();
  let n = 0;
  for (let tries = 0; n < N && tries < N * 6; tries++) {
    const x = (R() - 0.5) * 640, z = (R() - 0.5) * 760;
    if (Math.hypot(x, z) > 330) continue;
    const road = roadMask(x, z);
    let near = road * 0.6 + fbm(x * 0.03, z * 0.03, 3) * 0.5;
    for (const [cx, cz, cr] of CRATERS) near = Math.max(near, 1 - Math.hypot(x - cx, z - cz) / (cr * 2.2));
    if (R() > near * 0.9) continue;
    const s = 0.25 + R() ** 3 * 2.2;
    dummy.position.set(x, heightAt(x, z) + s * 0.15, z);
    dummy.quaternion.setFromUnitVectors(UP, normalAt(x, z));
    dummy.rotateY(R() * Math.PI * 2); dummy.rotateX((R() - 0.5) * 0.8);
    dummy.scale.set(s * (0.8 + R() * 0.8), s * (0.4 + R() * 0.4), s * (0.8 + R() * 0.8));
    dummy.updateMatrix();
    rubble.setMatrixAt(n, dummy.matrix);
    const v = 0.55 + R() * 0.5;
    rubble.setColorAt(n, col.setRGB(v, v * 0.95, v * 0.88));
    n++;
  }
  rubble.count = n; rubble.castShadow = false; rubble.receiveShadow = true;
  group.add(rubble);

  // Dry grass tufts (crossed quads) with wind sway
  const blade = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  const cross = new THREE.BufferGeometry();
  {
    const a = blade.clone(), b = blade.clone().rotateY(Math.PI / 2);
    const pos = [...a.attributes.position.array, ...b.attributes.position.array];
    const uv = [...a.attributes.uv.array, ...b.attributes.uv.array];
    const idx = [...a.index!.array, ...Array.from(b.index!.array).map((i) => i + 4)];
    cross.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    cross.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    cross.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    cross.setIndex(idx);
  }
  const grassMat = new THREE.MeshStandardMaterial({ map: grassTexture(), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 1, color: 0xc8b89a });
  const uTime = { value: 0 };
  grassMat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uTime;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 wp = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float sway = sin(uTime * 1.8 + wp.x * 0.15 + wp.z * 0.11) * 0.18 + sin(uTime * 3.7 + wp.z * 0.3) * 0.06;
        transformed.x += sway * position.y; transformed.z += sway * 0.6 * position.y;`);
  };
  const G = 7000;
  const CELL = 70;
  const cells = new Map<string, THREE.Matrix4[]>();
  let m = 0;
  for (let tries = 0; m < G && tries < G * 5; tries++) {
    const x = (R() - 0.5) * 660, z = (R() - 0.5) * 780;
    if (Math.hypot(x, z) > 335 || roadMask(x, z) > 0.2) continue;
    if (fbm(x * 0.012 + 40, z * 0.012, 3) < 0.47) continue;
    const p = new THREE.Vector3(x, 0, z);
    if (level.inside(p.setY(heightAt(x, z) + 0.5))) continue;
    const s = 0.7 + R() * 1.1;
    dummy.position.set(x, heightAt(x, z) - 0.05, z);
    dummy.rotation.set(0, R() * Math.PI, 0);
    dummy.scale.set(s * 1.3, s, s * 1.3);
    dummy.updateMatrix();
    const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key)!.push(dummy.matrix.clone()); m++;
  }
  // one instanced mesh per cell so off-screen grass is frustum culled
  for (const mats of cells.values()) {
    const im = new THREE.InstancedMesh(cross, grassMat, mats.length);
    mats.forEach((mm, i) => im.setMatrixAt(i, mm));
    im.computeBoundingSphere(); im.receiveShadow = true;
    group.add(im);
  }

  return { group, update: (t: number) => { uTime.value = t; } };
}
