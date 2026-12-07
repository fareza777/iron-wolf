import * as THREE from 'three';
import { fbm } from '../core/noise';
import { WORLD } from '../config';
import type { Assets } from '../core/assets';

// Road centerline (x,z) south -> north through the battle zones.
export const ROAD: [number, number][] = [
  [10, 420], [4, 300], [0, 220], [-6, 140], [-2, 70], [12, 10], [20, -60], [8, -130], [20, -200], [40, -260], [50, -420],
];
export const CRATERS: [number, number, number, number][] = [
  [-30, 175, 9, 2.2], [35, 120, 12, 2.8], [-45, 60, 8, 2], [55, 20, 10, 2.4], [-20, -20, 14, 3],
  [60, -95, 9, 2], [-55, -150, 11, 2.6], [70, -190, 13, 3], [5, -235, 10, 2.2], [-70, 110, 7, 1.6], [28, 230, 8, 1.8],
];

function distToRoad(x: number, z: number) {
  let best = 1e9;
  for (let i = 0; i < ROAD.length - 1; i++) {
    const [ax, az] = ROAD[i], [bx, bz] = ROAD[i + 1];
    const dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    const px = ax + dx * t - x, pz = az + dz * t - z;
    best = Math.min(best, Math.hypot(px, pz));
  }
  return best;
}

export function roadMask(x: number, z: number) {
  const d = distToRoad(x, z) + (fbm(x * 0.05, z * 0.05, 3) - 0.5) * 4;
  return 1 - THREE.MathUtils.smoothstep(d, 6, 9.5);
}

export function heightAt(x: number, z: number) {
  const r = Math.hypot(x, z);
  let h = (fbm(x * 0.006, z * 0.006, 5) - 0.5) * 14 + (fbm(x * 0.03 + 7, z * 0.03, 3) - 0.5) * 2.2;
  // bowl rim of hills enclosing the play area
  const rim = THREE.MathUtils.smoothstep(r, WORLD.playRadius - 40, WORLD.playRadius + 160);
  h += rim * (35 + fbm(x * 0.01 + 3, z * 0.01, 4) * 70);
  // flatten along road
  const rm = 1 - THREE.MathUtils.smoothstep(distToRoad(x, z), 7, 22);
  h = THREE.MathUtils.lerp(h, h * 0.25, rm);
  for (const [cx, cz, cr, cd] of CRATERS) {
    const d = Math.hypot(x - cx, z - cz) / cr;
    if (d < 1.6) h += d < 1 ? -cd * (1 - d * d) : cd * 0.35 * Math.sin(((d - 1) / 0.6) * Math.PI);
  }
  return h;
}

export function normalAt(x: number, z: number, out = new THREE.Vector3()) {
  const e = 0.8;
  return out.set(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e)).normalize();
}

export function createTerrain(assets: Assets) {
  const size = WORLD.size * 2, seg = 320;
  const geo = new THREE.PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const splat = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = heightAt(x, z);
    pos.setY(i, h);
    uv.setXY(i, x / 4, z / 4);
    let mud = THREE.MathUtils.smoothstep(fbm(x * 0.02 + 11, z * 0.02, 4), 0.56, 0.72);
    for (const [cx, cz, cr] of CRATERS) mud = Math.max(mud, 1 - THREE.MathUtils.smoothstep(Math.hypot(x - cx, z - cz) / cr, 0.6, 1.5));
    splat[i * 2] = mud;
    splat[i * 2 + 1] = roadMask(x, z);
  }
  geo.setAttribute('splat', new THREE.BufferAttribute(splat, 2));
  geo.computeVertexNormals();

  const T = (n: string) => assets.textures.get(n)!;
  const mat = new THREE.MeshStandardMaterial({ map: T('rocky_terrain_02_diff'), normalMap: T('rocky_terrain_02_nor'), roughness: 1, metalness: 0 });
  mat.normalScale.set(1.8, 1.8);
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, {
      tRockArm: { value: T('rocky_terrain_02_arm') },
      tMud: { value: T('brown_mud_dry_diff') }, tMudN: { value: T('brown_mud_dry_nor') }, tMudArm: { value: T('brown_mud_dry_arm') },
      tAsp: { value: T('aerial_asphalt_01_diff') }, tAspN: { value: T('aerial_asphalt_01_nor') }, tAspArm: { value: T('aerial_asphalt_01_arm') },
    });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 splat; varying vec2 vSplat; varying vec2 vTUv; varying vec3 vTWorld;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvSplat = splat; vTUv = uv; vTWorld = (modelMatrix * vec4(position,1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D tRockArm, tMud, tMudN, tMudArm, tAsp, tAspN, tAspArm;
        varying vec2 vSplat; varying vec2 vTUv; varying vec3 vTWorld;
        float tHash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
        float tNoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
          return mix(mix(tHash(i),tHash(i+vec2(1,0)),f.x), mix(tHash(i+vec2(0,1)),tHash(i+vec2(1,1)),f.x), f.y); }
        vec3 tW;`)
      .replace('#include <map_fragment>', `
        float n1 = tNoise(vTWorld.xz * 0.15) * 0.6 + tNoise(vTWorld.xz * 0.6) * 0.4;
        float hBlend = texture2D(map, vTUv).r - 0.5;
        float wMud = smoothstep(0.42, 0.58, vSplat.x + (n1 - 0.5) * 0.5 + hBlend * 0.5);
        float wAsp = smoothstep(0.4, 0.6, vSplat.y + (n1 - 0.5) * 0.35);
        tW = vec3(1.0 - wMud, wMud, 0.0); tW *= (1.0 - wAsp); tW.z = wAsp;
        vec2 uvR = vTUv; vec2 uvM = vTUv * 1.3 + 0.37; vec2 uvA = vTUv * 0.8;
        vec3 cR = texture2D(map, uvR).rgb, cM = texture2D(tMud, uvM).rgb, cA = texture2D(tAsp, uvA).rgb;
        cR = mix(vec3(dot(cR, vec3(0.333))), cR, 0.35) * vec3(1.12, 0.98, 0.84);
        cA = vec3(dot(cA, vec3(0.333))) * vec3(0.62, 0.6, 0.58);
        cM = mix(cM, vec3(dot(cM, vec3(0.333))) * vec3(1.08, 0.98, 0.86), 0.45) * 0.85;
        vec3 macro = texture2D(map, vTUv * 0.071).rgb;
        vec3 tCol = cR * tW.x + cM * tW.y + cA * tW.z;
        tCol *= mix(0.88, 1.12, dot(macro, vec3(0.33)) * 1.4);
        tCol *= mix(0.82, 1.08, tNoise(vTWorld.xz * 0.02));
        diffuseColor.rgb *= tCol * vec3(1.02, 0.95, 0.88);`)
      .replace('#include <roughnessmap_fragment>', `
        vec3 aR = texture2D(tRockArm, uvR).rgb, aM = texture2D(tMudArm, uvM).rgb, aA = texture2D(tAspArm, uvA).rgb;
        vec3 tArm = aR * tW.x + aM * tW.y + aA * tW.z;
        float roughnessFactor = clamp(tArm.g * 1.05, 0.5, 1.0);
        diffuseColor.rgb *= mix(1.0, tArm.r, 0.8);`)
      .replace('vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;', `
        vec3 mapN = (texture2D(normalMap, uvR).xyz * tW.x + texture2D(tMudN, uvM).xyz * tW.y + texture2D(tAspN, uvA).xyz * tW.z) * 2.0 - 1.0;`);
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}
