import * as THREE from 'three';
import { heightAt, normalAt, roadMask, CRATERS } from './terrain';
import { rng, fbm } from '../core/noise';
import type { Level } from './level';

/** Grounded concrete rubble slabs and desert boulders clustered around ruins, craters and road edges. */
export function createScatter(level: Level) {
  const group = new THREE.Group();
  const R = rng(99);
  const dummy = new THREE.Object3D();
  const UP = new THREE.Vector3(0, 1, 0);

  const rubbleGeo = new THREE.DodecahedronGeometry(0.55, 0);
  const rubbleMat = new THREE.MeshStandardMaterial({ color: 0x82786e, roughness: 0.94, metalness: 0.04, flatShading: true });
  const N = 1500;
  const rubble = new THREE.InstancedMesh(rubbleGeo, rubbleMat, N);
  const col = new THREE.Color();
  let n = 0;

  // Cluster rubble tightly around building/ruin foundations to seamlessly hide base seams!
  for (const c of level.colliders) {
    if (c.hx < 4 && c.hz < 4) continue;
    for (let k = 0; k < 10 && n < N; k++) {
      const ang = R() * Math.PI * 2;
      const rad = Math.max(c.hx, c.hz) * (0.9 + R() * 0.45);
      const x = c.x + Math.cos(ang) * rad, z = c.z + Math.sin(ang) * rad;
      const s = 0.45 + R() ** 2 * 1.9;
      dummy.position.set(x, heightAt(x, z) + s * 0.14, z);
      dummy.quaternion.setFromUnitVectors(UP, normalAt(x, z));
      dummy.rotateY(R() * Math.PI * 2); dummy.rotateX((R() - 0.5) * 0.7);
      dummy.scale.set(s * (0.9 + R() * 0.8), s * (0.35 + R() * 0.35), s * (0.9 + R() * 0.8));
      dummy.updateMatrix();
      rubble.setMatrixAt(n, dummy.matrix);
      const v = 0.55 + R() * 0.42;
      rubble.setColorAt(n, col.setRGB(v, v * 0.95, v * 0.88));
      n++;
    }
  }

  // Scatter smaller rocks & concrete debris along road shoulders & blast craters
  for (let tries = 0; n < N && tries < N * 5; tries++) {
    const x = (R() - 0.5) * 620, z = (R() - 0.5) * 700;
    if (Math.hypot(x, z) > 325 || roadMask(x, z) > 0.55) continue;
    let near = fbm(x * 0.025, z * 0.025, 3) * 0.45;
    for (const [cx, cz, cr] of CRATERS) near = Math.max(near, 1 - Math.hypot(x - cx, z - cz) / (cr * 2.2));
    if (R() > near) continue;
    const s = 0.3 + R() ** 3 * 2.0;
    dummy.position.set(x, heightAt(x, z) + s * 0.12, z);
    dummy.quaternion.setFromUnitVectors(UP, normalAt(x, z));
    dummy.rotateY(R() * Math.PI * 2); dummy.rotateX((R() - 0.5) * 0.8);
    dummy.scale.set(s * (0.8 + R() * 0.8), s * (0.35 + R() * 0.35), s * (0.8 + R() * 0.8));
    dummy.updateMatrix();
    rubble.setMatrixAt(n, dummy.matrix);
    const v = 0.55 + R() * 0.45;
    rubble.setColorAt(n, col.setRGB(v, v * 0.95, v * 0.88));
    n++;
  }
  rubble.count = n;
  rubble.castShadow = false;
  rubble.receiveShadow = true;
  rubble.computeBoundingSphere();
  group.add(rubble);

  return { group, update: (_t: number) => {} };
}
