import * as THREE from 'three';
import { heightAt, normalAt, roadMask, CRATERS } from './terrain';
import { rng, fbm } from '../core/noise';
import type { Level } from './level';
import type { Assets } from '../core/assets';

type Kind = 'rock_cluster' | 'rock_single' | 'debris_slab' | 'debris_block' | 'debris_beam' | 'debris_small';
interface Spot { m: THREE.Matrix4; c: THREE.Color }

/**
 * Ground dressing from the Blender debris kit (models/debris.glb): fractured concrete chunks with rebar and decimated
 * Poly Haven desert boulders. Rock clusters and slabs line building footprints to bury their base seams; single rocks
 * and small chunks dot road shoulders and craters; tiny instanced pebbles fill in between.
 */
export function createScatter(level: Level, assets: Assets) {
  const group = new THREE.Group();
  group.name = 'scatter';
  const R = rng(99);
  const dummy = new THREE.Object3D();
  const UP = new THREE.Vector3(0, 1, 0);
  const kit = assets.get('debris')?.scene;
  kit?.updateMatrixWorld(true);
  const parts = new Map<Kind, { meshes: THREE.Mesh[]; box: THREE.Box3 }>();
  const spots = new Map<Kind, Spot[]>();
  for (const k of ['rock_cluster', 'rock_single', 'debris_slab', 'debris_block', 'debris_beam', 'debris_small'] as Kind[]) {
    const root = kit?.getObjectByName(k);
    if (!root) continue;
    const meshes: THREE.Mesh[] = [];
    root.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
    parts.set(k, { meshes, box: new THREE.Box3().setFromObject(root) });
    spots.set(k, []);
  }
  const col = new THREE.Color();

  /** Queue one piece: sits on the terrain, tilted to its slope, sunk by `sink` of its height. */
  const put = (k: Kind, x: number, z: number, s: number, tilt: number, sink: number, tint: number) => {
    const p = parts.get(k);
    if (!p) return false;
    const sy = k === 'debris_slab' ? s * 1.7 : s, h = (p.box.max.y - p.box.min.y) * sy;
    dummy.position.set(x, heightAt(x, z) - p.box.min.y * sy - h * sink, z);
    dummy.quaternion.setFromUnitVectors(UP, normalAt(x, z));
    dummy.rotateY(R() * Math.PI * 2); dummy.rotateX((R() - 0.5) * tilt); dummy.rotateZ((R() - 0.5) * tilt);
    dummy.scale.set(s, k === 'debris_slab' ? s * 1.7 : s, s);
    dummy.updateMatrix();
    spots.get(k)!.push({ m: dummy.matrix.clone(), c: k.startsWith('rock') ? new THREE.Color().setRGB(tint * 0.56, tint * 0.5, tint * 0.48) : new THREE.Color().setRGB(tint * 0.6, tint * 0.54, tint * 0.47) });
    return true;
  };
  const pick = <T,>(w: [T, number][]) => { let r = R() * w.reduce((a, b) => a + b[1], 0); for (const [v, n] of w) if ((r -= n) <= 0) return v; return w[0][0]; };

  // Rubble piles hug every large footprint so the wall base disappears into broken concrete and rock.
  if (parts.size) for (const c of level.colliders) {
    if (c.hx < 4 && c.hz < 4) continue;
    const big = Math.max(c.hx, c.hz) > 9;
    const piles = Math.round((c.hx + c.hz) * (big ? 0.32 : 0.14));
    for (let i = 0; i < piles; i++) {
      // pile centre on the footprint edge, straddling the wall line
      const alongX = R() < c.hx / (c.hx + c.hz);
      const sd = R() < 0.5 ? -1 : 1, t = R() * 2 - 1;
      const out = -0.5 + R() * (big ? 2 : 1.2);
      const lx = alongX ? t * c.hx : sd * (c.hx + out), lz = alongX ? sd * (c.hz + out) : t * c.hz;
      const px = c.x + lx * c.c + lz * c.s, pz = c.z - lx * c.s + lz * c.c;
      if (big) put('rock_cluster', px, pz, 1.4 + R() * 1.4, 0.15, 0.15, 0.7 + R() * 0.25);
      const extra = big ? 3 + Math.floor(R() * 4) : 1 + Math.floor(R() * 2);
      for (let j = 0; j < extra; j++) {
        const a = R() * Math.PI * 2, r = 1 + R() * (big ? 4.5 : 2.2);
        const k = pick<Kind>(big
          ? [['debris_slab', 3], ['debris_block', 2], ['debris_beam', 1.2], ['debris_small', 3], ['rock_single', 1]]
          : [['debris_small', 3], ['debris_block', 1.5], ['rock_single', 1]]);
        const s = k === 'debris_small' ? 0.7 + R() * 1.1 : k === 'rock_single' ? 0.8 + R() * 1.2 : (big ? 0.8 + R() * 1.0 : 0.6 + R() * 0.5);
        put(k, px + Math.cos(a) * r, pz + Math.sin(a) * r, s, 0.7, 0.25, 0.62 + R() * 0.3);
      }
    }
  }

  // Boulders and loose concrete along road shoulders, blast craters and noisy patches of open ground.
  let placed = 0;
  for (let tries = 0; placed < 300 && tries < 300 * 12; tries++) {
    const x = (R() - 0.5) * 620, z = (R() - 0.5) * 700;
    if (Math.hypot(x, z) > 325 || roadMask(x, z) > 0.5) continue;
    let near = fbm(x * 0.025, z * 0.025, 3) * 0.4;
    for (const [cx, cz, cr] of CRATERS) near = Math.max(near, 1 - Math.hypot(x - cx, z - cz) / (cr * 2.2));
    if (R() > near) continue;
    const k = pick<Kind>([['rock_single', 3], ['debris_small', 2], ['rock_cluster', 0.35], ['debris_block', 0.5]]);
    const s = k === 'rock_single' ? 0.7 + R() ** 2 * 2.6 : k === 'rock_cluster' ? 0.8 + R() * 0.8 : 0.6 + R() * 1.2;
    if (put(k, x, z, s, 0.5, 0.22, 0.75 + R() * 0.3)) placed++;
  }

  // One InstancedMesh per kind, part and 100 m band along the valley, so off-screen bands are frustum culled.
  for (const [k, all] of spots) {
    const bands = new Map<number, Spot[]>();
    for (const sp of all) {
      const b = Math.floor(sp.m.elements[14] / 100);
      if (!bands.has(b)) bands.set(b, []);
      bands.get(b)!.push(sp);
    }
    for (const mesh of parts.get(k)!.meshes) {
      const mat = (mesh.material as THREE.MeshStandardMaterial).clone();
      mat.envMapIntensity = 0.5;
      mat.roughness = Math.max(mat.roughness, 0.85);
      const tmp = new THREE.Matrix4();
      for (const list of bands.values()) {
        const im = new THREE.InstancedMesh(mesh.geometry, mat, list.length);
        im.name = k;
        list.forEach((sp, i) => { im.setMatrixAt(i, tmp.multiplyMatrices(sp.m, mesh.matrixWorld)); im.setColorAt(i, sp.c); });
        im.castShadow = false;
        im.receiveShadow = true;
        im.computeBoundingSphere();
        group.add(im);
      }
    }
  }

  // Tiny pebbles: cheap flat-shaded instances that break up the terrain between the larger pieces.
  const pebbleGeo = new THREE.DodecahedronGeometry(0.5, 0);
  const pebbleMat = new THREE.MeshStandardMaterial({ color: 0x6f655b, roughness: 0.95, metalness: 0, flatShading: true });
  const N = 900;
  const pebbles = new THREE.InstancedMesh(pebbleGeo, pebbleMat, N);
  let n = 0;
  for (let tries = 0; n < N && tries < N * 6; tries++) {
    const x = (R() - 0.5) * 620, z = (R() - 0.5) * 700;
    if (Math.hypot(x, z) > 325 || roadMask(x, z) > 0.6) continue;
    let near = 0.15 + fbm(x * 0.03, z * 0.03, 3) * 0.5;
    for (const [cx, cz, cr] of CRATERS) near = Math.max(near, 1 - Math.hypot(x - cx, z - cz) / (cr * 2.5));
    if (R() > near) continue;
    const s = 0.12 + R() ** 2 * 0.4;
    dummy.position.set(x, heightAt(x, z) + s * 0.1, z);
    dummy.quaternion.setFromUnitVectors(UP, normalAt(x, z));
    dummy.rotateY(R() * Math.PI * 2); dummy.rotateX((R() - 0.5) * 0.8);
    dummy.scale.set(s * (0.8 + R() * 0.8), s * (0.4 + R() * 0.3), s * (0.8 + R() * 0.8));
    dummy.updateMatrix();
    pebbles.setMatrixAt(n, dummy.matrix);
    const v = 0.7 + R() * 0.4;
    pebbles.setColorAt(n, col.setRGB(v, v * 0.95, v * 0.88));
    n++;
  }
  pebbles.count = n;
  pebbles.receiveShadow = true;
  pebbles.computeBoundingSphere();
  group.add(pebbles);

  return { group, update: (_t: number) => {} };
}
