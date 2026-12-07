import * as THREE from 'three';
import { fbm } from '../core/noise';
import { WORLD } from '../config';
import type { Assets } from '../core/assets';

export const ROAD: [number, number][] = [
  [0, 380], [0, 290], [0, 210], [-4, 130], [2, 60], [10, -10], [16, -90], [20, -160], [22, -230], [30, -360],
];
export const CRATERS: [number, number, number, number][] = [
  [-28, 175, 9, 1.8], [32, 125, 11, 2.2], [-42, 55, 8, 1.8], [48, 15, 10, 2.1], [-22, -30, 12, 2.4],
  [54, -95, 9, 1.8], [-50, -145, 10, 2.2], [65, -195, 11, 2.3], [-10, -245, 9, 1.9],
];

export function distToRoad(x: number, z: number) {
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
  const d = distToRoad(x, z) + (fbm(x * 0.05, z * 0.05, 3) - 0.5) * 3.5;
  return 1 - THREE.MathUtils.smoothstep(d, 7.5, 11.5);
}

export function heightAt(x: number, z: number) {
  const r = Math.hypot(x, z);
  let h = (fbm(x * 0.006, z * 0.006, 4) - 0.5) * 11 + (fbm(x * 0.03 + 7, z * 0.03, 3) - 0.5) * 1.6 + (fbm(x * 0.09 + 3, z * 0.09, 2) - 0.5) * 0.6;
  const rim = THREE.MathUtils.smoothstep(r, WORLD.playRadius - 30, WORLD.playRadius + 150);
  h += rim * (38 + fbm(x * 0.01 + 3, z * 0.01, 4) * 72);
  // Keep main highway and Boss Plaza smoothly graded for clean tactical combat
  const rm = 1 - THREE.MathUtils.smoothstep(distToRoad(x, z), 9, 26);
  const plaza = 1 - THREE.MathUtils.smoothstep(Math.hypot(x - 22, z + 210), 45, 85);
  h = THREE.MathUtils.lerp(h, h * 0.2, Math.max(rm, plaza));
  for (const [cx, cz, cr, cd] of CRATERS) {
    const d = Math.hypot(x - cx, z - cz) / cr;
    if (d < 1.6) h += d < 1 ? -cd * (1 - d * d) : cd * 0.32 * Math.sin(((d - 1) / 0.6) * Math.PI);
  }
  return h;
}

export function normalAt(x: number, z: number, out = new THREE.Vector3()) {
  const e = 0.9;
  return out.set(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e)).normalize();
}

export function createTerrain(assets: Assets) {
  const size = WORLD.size * 2, seg = 180;
  const geo = new THREE.PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const splat = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    pos.setY(i, heightAt(x, z));
    uv.setXY(i, x / 5, z / 5);
    let mud = THREE.MathUtils.smoothstep(fbm(x * 0.02 + 11, z * 0.02, 3), 0.54, 0.72);
    for (const [cx, cz, cr] of CRATERS) mud = Math.max(mud, 1 - THREE.MathUtils.smoothstep(Math.hypot(x - cx, z - cz) / cr, 0.6, 1.5));
    splat[i * 2] = mud;
    splat[i * 2 + 1] = roadMask(x, z);
  }
  geo.setAttribute('splat', new THREE.BufferAttribute(splat, 2));
  geo.computeVertexNormals();

  const T = (n: string) => assets.textures.get(n)!;
  const mat = new THREE.MeshStandardMaterial({ map: T('rocky_terrain_02_diff'), normalMap: T('rocky_terrain_02_nor'), roughness: 1, metalness: 0 });
  mat.normalScale.set(1.6, 1.6);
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
        float n1 = tNoise(vTWorld.xz * 0.14) * 0.6 + tNoise(vTWorld.xz * 0.55) * 0.4;
        float hBlend = texture2D(map, vTUv).r - 0.5;
        float wMud = smoothstep(0.42, 0.58, vSplat.x + (n1 - 0.5) * 0.45 + hBlend * 0.4);
        float wAsp = smoothstep(0.42, 0.58, vSplat.y + (n1 - 0.5) * 0.3);
        tW = vec3(1.0 - wMud, wMud, 0.0); tW *= (1.0 - wAsp); tW.z = wAsp;
        vec2 uvR = vTUv; vec2 uvM = vTUv * 1.25 + 0.37; vec2 uvA = vTUv * 0.75;
        vec3 cR = texture2D(map, uvR).rgb, cM = texture2D(tMud, uvM).rgb, cA = texture2D(tAsp, uvA).rgb;
        cR = mix(vec3(dot(cR, vec3(0.333))), cR, 0.35) * vec3(1.16, 1.0, 0.85);
        cM = mix(cM, vec3(dot(cM, vec3(0.333))) * vec3(1.05, 0.94, 0.82), 0.4) * 0.82;
        cA = vec3(dot(cA, vec3(0.333))) * vec3(0.56, 0.55, 0.54);
        vec3 macro = texture2D(map, vTUv * 0.06).rgb;
        vec3 tCol = cR * tW.x + cM * tW.y + cA * tW.z;
        tCol *= mix(0.86, 1.14, dot(macro, vec3(0.33)) * 1.4);
        tCol *= mix(0.85, 1.06, tNoise(vTWorld.xz * 0.025));
        float slope = 1.0 - clamp(normalize(vNormal).y, 0.0, 1.0);
        tCol *= mix(1.0, 0.62, smoothstep(0.08, 0.35, slope));
        diffuseColor.rgb *= tCol;`)
      .replace('#include <roughnessmap_fragment>', `
        vec3 aR = texture2D(tRockArm, uvR).rgb, aM = texture2D(tMudArm, uvM).rgb, aA = texture2D(tAspArm, uvA).rgb;
        vec3 tArm = aR * tW.x + aM * tW.y + aA * tW.z;
        float roughnessFactor = clamp(tArm.g * 1.05, 0.55, 1.0);
        diffuseColor.rgb *= mix(1.0, tArm.r, 0.75);`)
      .replace('vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;', `
        vec3 mapN = (texture2D(normalMap, uvR).xyz * tW.x + texture2D(tMudN, uvM).xyz * tW.y + texture2D(tAspN, uvA).xyz * tW.z) * 2.0 - 1.0;`);
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}
