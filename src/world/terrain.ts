import * as THREE from 'three';
import { fbm } from '../core/noise';
import { WORLD } from '../config';
import type { Assets } from '../core/assets';

export const ROAD: [number, number][] = [
  [0, 390], [0, 290], [0, 210], [-4, 130], [2, 60], [10, -10], [16, -90], [20, -160], [22, -230], [30, -370],
];
// East Rail Yard spur road leading to Sector 2 Relay Outpost
export const SPUR_ROAD: [number, number][] = [
  [-2, 115], [46, 112], [95, 102], [128, 72], [116, 12], [58, -12], [10, -10],
];
// Chapter 2 West Loop: Comms Plaza -> West Aquifer Basin (S6) -> Shattered Viaduct (S7) -> Ashen Fuel Depot (S8)
export const WEST_ROAD: [number, number][] = [
  [22, -210], [-75, -198], [-175, -175], [-222, -100], [-230, -20], [-212, 82], [-165, 165], [-85, 180], [-4, 130],
];
// Chapter 2 East Citadel Road: East Rail Yard / Comms Plaza -> Sunken Reactor Yard (S9) -> Dominion Citadel (S10)
export const CITADEL_ROAD: [number, number][] = [
  [128, 72], [176, -35], [205, -145], [232, -218], [245, -275], [135, -255], [22, -210],
];

export const CRATERS: [number, number, number, number][] = [
  [-28, 175, 9, 1.8], [32, 125, 11, 2.2], [-42, 55, 8, 1.8], [48, 15, 10, 2.1], [-22, -30, 12, 2.4],
  [54, -95, 9, 1.8], [-50, -145, 10, 2.2], [65, -195, 11, 2.3], [-10, -245, 9, 1.9],
  [92, 68, 10, 2.0], [134, 34, 9, 1.9],
  // Chapter 2 craters across the 5 new locations
  [-150, -155, 12, 2.2], [-200, -190, 11, 2.0], [-240, 10, 10, 2.1], [-185, 145, 12, 2.2], [190, -125, 11, 2.0], [260, -260, 13, 2.4],
];

function distToPolyline(pts: [number, number][], x: number, z: number) {
  let best = 1e9;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    const px = ax + dx * t - x, pz = az + dz * t - z;
    best = Math.min(best, Math.hypot(px, pz));
  }
  return best;
}

export function distToRoad(x: number, z: number) {
  return Math.min(
    distToPolyline(ROAD, x, z),
    distToPolyline(SPUR_ROAD, x, z),
    distToPolyline(WEST_ROAD, x, z),
    distToPolyline(CITADEL_ROAD, x, z),
  );
}

export function roadMask(x: number, z: number) {
  const d = distToRoad(x, z) + (fbm(x * 0.05, z * 0.05, 3) - 0.5) * 3.2;
  return 1 - THREE.MathUtils.smoothstep(d, 7.5, 11.5);
}

/** Exact analytic terrain height (used to bake the fast lookup table). */
function computeHeight(x: number, z: number) {
  const r = Math.hypot(x, z);
  let h = (fbm(x * 0.006, z * 0.006, 4) - 0.5) * 11
    + (fbm(x * 0.03 + 7, z * 0.03, 3) - 0.5) * 1.6
    + (fbm(x * 0.09 + 3, z * 0.09, 2) - 0.5) * 0.6;
  const rim = THREE.MathUtils.smoothstep(r, WORLD.playRadius - 24, WORLD.playRadius + 165);
  // Natural sweeping desert mountain ridge profile around the valley bowl
  const ridge = fbm(x * 0.009 + 3, z * 0.009, 4) * 0.72 + fbm(x * 0.022 - 4, z * 0.022, 3) * 0.28;
  h += rim * (38 + ridge * 82);
  // Grade main highway, Chapter 1 & Chapter 2 arenas smoothly for clean mech combat
  const rm = 1 - THREE.MathUtils.smoothstep(distToRoad(x, z), 9, 26);
  const plaza = 1 - THREE.MathUtils.smoothstep(Math.hypot(x - 22, z + 210), 48, 88);
  const eastYard = 1 - THREE.MathUtils.smoothstep(Math.hypot(x - 110, z - 55), 42, 78);
  const s6Basin = 1 - THREE.MathUtils.smoothstep(Math.hypot(x + 175, z + 175), 50, 92);
  const s7Viaduct = 1 - THREE.MathUtils.smoothstep(Math.hypot(x + 230, z + 20), 46, 86);
  const s8Depot = 1 - THREE.MathUtils.smoothstep(Math.hypot(x + 165, z - 165), 50, 90);
  const s9Reactor = 1 - THREE.MathUtils.smoothstep(Math.hypot(x - 205, z + 145), 50, 90);
  const s10Citadel = 1 - THREE.MathUtils.smoothstep(Math.hypot(x - 245, z + 275), 62, 105);
  h = THREE.MathUtils.lerp(h, h * 0.18, Math.max(rm, plaza, eastYard, s6Basin, s7Viaduct, s8Depot, s9Reactor, s10Citadel));
  for (const [cx, cz, cr, cd] of CRATERS) {
    const d = Math.hypot(x - cx, z - cz) / cr;
    if (d < 1.6) h += d < 1 ? -cd * (1 - d * d) : cd * 0.32 * Math.sin(((d - 1) / 0.6) * Math.PI);
  }
  return h;
}

// Pre-baked 512x512 height grid (~1 MB RAM): makes heightAt() ~80x faster during projectile raycasts & scatter!
const GRID_N = 512;
const GRID_HALF = WORLD.size;
const GRID_STEP = (GRID_HALF * 2) / (GRID_N - 1);
let heightGrid: Float32Array | null = null;

function ensureHeightGrid() {
  if (heightGrid) return heightGrid;
  heightGrid = new Float32Array(GRID_N * GRID_N);
  for (let iz = 0; iz < GRID_N; iz++) {
    const z = -GRID_HALF + iz * GRID_STEP;
    const row = iz * GRID_N;
    for (let ix = 0; ix < GRID_N; ix++) {
      const x = -GRID_HALF + ix * GRID_STEP;
      heightGrid[row + ix] = computeHeight(x, z);
    }
  }
  return heightGrid;
}

export function heightAt(x: number, z: number) {
  const g = ensureHeightGrid();
  const gx = (x + GRID_HALF) / GRID_STEP;
  const gz = (z + GRID_HALF) / GRID_STEP;
  if (gx < 0 || gx >= GRID_N - 1 || gz < 0 || gz >= GRID_N - 1) return computeHeight(x, z);
  const ix = gx | 0, iz = gz | 0;
  const fx = gx - ix, fz = gz - iz;
  const row0 = iz * GRID_N + ix;
  const row1 = row0 + GRID_N;
  const a = g[row0] + (g[row0 + 1] - g[row0]) * fx;
  const b = g[row1] + (g[row1 + 1] - g[row1]) * fx;
  return a + (b - a) * fz;
}

export function normalAt(x: number, z: number, out = new THREE.Vector3()) {
  const e = 1.1;
  return out.set(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e)).normalize();
}

export function createTerrain(assets: Assets) {
  ensureHeightGrid();
  const size = WORLD.size * 2, seg = 220;
  const geo = new THREE.PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  // splat: x = mud, y = road asphalt, z = distance from road centerline (0..1 for faded dashed markings)
  const splat = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    pos.setY(i, heightAt(x, z));
    uv.setXY(i, x / 5, z / 5);
    let mud = THREE.MathUtils.smoothstep(fbm(x * 0.02 + 11, z * 0.02, 3), 0.54, 0.72);
    for (const [cx, cz, cr] of CRATERS) mud = Math.max(mud, 1 - THREE.MathUtils.smoothstep(Math.hypot(x - cx, z - cz) / cr, 0.6, 1.5));
    const dRoad = distToRoad(x, z);
    splat[i * 3] = mud;
    splat[i * 3 + 1] = roadMask(x, z);
    splat[i * 3 + 2] = Math.min(1, dRoad / 10);
  }
  geo.setAttribute('splat', new THREE.BufferAttribute(splat, 3));
  geo.computeVertexNormals();

  const T = (n: string) => assets.textures.get(n)!;
  const uTime = { value: 0 };
  const mat = new THREE.MeshStandardMaterial({ map: T('rocky_terrain_02_diff'), normalMap: T('rocky_terrain_02_nor'), roughness: 1, metalness: 0 });
  mat.normalScale.set(2.1, 2.1);
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, {
      uTime,
      tRockArm: { value: T('rocky_terrain_02_arm') },
      tMud: { value: T('brown_mud_dry_diff') }, tMudN: { value: T('brown_mud_dry_nor') }, tMudArm: { value: T('brown_mud_dry_arm') },
      tAsp: { value: T('aerial_asphalt_01_diff') }, tAspN: { value: T('aerial_asphalt_01_nor') }, tAspArm: { value: T('aerial_asphalt_01_arm') },
    });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 splat; varying vec3 vSplat; varying vec2 vTUv; varying vec3 vTWorld;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvSplat = splat; vTUv = uv; vTWorld = (modelMatrix * vec4(position,1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uTime;
        uniform sampler2D tRockArm, tMud, tMudN, tMudArm, tAsp, tAspN, tAspArm;
        varying vec3 vSplat; varying vec2 vTUv; varying vec3 vTWorld;
        float tHash(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
        float tNoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
          return mix(mix(tHash(i),tHash(i+vec2(1,0)),f.x), mix(tHash(i+vec2(0,1)),tHash(i+vec2(1,1)),f.x), f.y); }
        vec3 tW; float tWet; float tMagma;`)
      .replace('#include <map_fragment>', `
        float n1 = tNoise(vTWorld.xz * 0.14) * 0.6 + tNoise(vTWorld.xz * 0.55) * 0.4;
        vec2 uvR = vTUv; vec2 uvM = vTUv * 1.25 + 0.37; vec2 uvA = vTUv * 0.78;
        vec3 cR = texture2D(map, uvR).rgb;
        // High-frequency micro-grit detail layer so ground right beside the mech stays crisp and granular
        float micro = dot(texture2D(map, uvR * 3.7).rgb, vec3(0.333));
        float hBlend = cR.r - 0.5;
        float wMud = smoothstep(0.42, 0.58, vSplat.x + (n1 - 0.5) * 0.45 + hBlend * 0.4);
        float wAsp = smoothstep(0.42, 0.58, vSplat.y + (n1 - 0.5) * 0.3);
        tW = vec3(1.0 - wMud, wMud, 0.0); tW *= (1.0 - wAsp); tW.z = wAsp;
        cR = mix(vec3(dot(cR, vec3(0.333))), cR, 0.42) * vec3(1.16, 1.0, 0.85) * mix(0.86, 1.14, micro);
        vec3 cM = vec3(0.0);
        if (tW.y > 0.01) {
          cM = texture2D(tMud, uvM).rgb;
          cM = mix(cM, vec3(dot(cM, vec3(0.333))) * vec3(1.05, 0.94, 0.82), 0.35) * 0.84 * mix(0.88, 1.12, micro);
        }
        vec3 cA = vec3(0.0);
        if (tW.z > 0.01) {
          cA = texture2D(tAsp, uvA).rgb;
          float aspMicro = dot(texture2D(tAsp, uvA * 3.4).rgb, vec3(0.333));
          cA = vec3(dot(cA, vec3(0.333))) * vec3(0.56, 0.55, 0.54) * mix(0.86, 1.14, aspMicro);
          // Subtle darkened dual mech/convoy tread ruts + faded amber highway dashes & edge lines
          float rut = (1.0 - smoothstep(0.04, 0.16, abs(vSplat.z - 0.36))) * 0.22;
          cA *= (1.0 - rut);
          float wear = smoothstep(0.30, 0.62, tNoise(vTWorld.xz * 0.45));
          float dash = smoothstep(0.35, 0.55, sin(vTWorld.z * 0.42 + vTWorld.x * 0.12));
          float centerLine = (1.0 - smoothstep(0.025, 0.065, vSplat.z)) * dash * wear;
          float edgeLine = (1.0 - smoothstep(0.0, 0.05, abs(vSplat.z - 0.72))) * wear * 0.58;
          cA = mix(cA, vec3(0.80, 0.58, 0.24), centerLine * 0.62);
          cA = mix(cA, vec3(0.70, 0.67, 0.60), edgeLine * 0.48);
        }
        vec3 macro = texture2D(map, vTUv * 0.055).rgb;
        vec3 tCol = cR * tW.x + cM * tW.y + cA * tW.z;
        tCol *= mix(0.82, 1.18, dot(macro, vec3(0.33)) * 1.42);
        tCol *= mix(0.85, 1.08, tNoise(vTWorld.xz * 0.024));
        // Stratified cliff/slope darkening + rock bands on steep valley perimeter hills
        float slope = 1.0 - clamp(normalize(vNormal).y, 0.0, 1.0);
        float strata = 0.82 + 0.18 * sin(vTWorld.y * 0.92 + tNoise(vTWorld.xz * 0.04) * 6.0);
        tCol *= mix(1.0, 0.50 * strata, smoothstep(0.08, 0.34, slope));

        // 4 DISTINCT BIOME GROUND PROFILES (zero extra textures — pure world-space blending!)
        float bAq  = 1.0 - smoothstep(55.0, 130.0, length(vTWorld.xz - vec2(-175.0, -175.0))); // Ch3 West Aquifer: flooded slate-teal basin
        float bCan = 1.0 - smoothstep(52.0, 125.0, length(vTWorld.xz - vec2(-230.0,  -20.0))); // Ch4 Viaduct: terracotta red canyon sandstone
        float bAsh = 1.0 - smoothstep(52.0, 120.0, length(vTWorld.xz - vec2(-165.0,  165.0))); // Ch4 Fuel Depot: charred soot & oil earth
        float bRea = 1.0 - smoothstep(55.0, 125.0, length(vTWorld.xz - vec2( 205.0, -145.0))); // Ch5 Reactor Yard: dark storm steel-slate
        float bCit = 1.0 - smoothstep(65.0, 145.0, length(vTWorld.xz - vec2( 245.0, -275.0))); // Ch5 Dominion Citadel: volcanic obsidian basalt
        tCol = mix(tCol, tCol * vec3(0.56, 0.74, 0.84), bAq * 0.88);
        tCol = mix(tCol, tCol * vec3(1.30, 0.72, 0.44), bCan * 0.90);
        tCol = mix(tCol, tCol * vec3(0.46, 0.43, 0.41), bAsh * 0.85);
        tCol = mix(tCol, tCol * vec3(0.50, 0.55, 0.72), bRea * 0.80);
        tCol = mix(tCol, tCol * vec3(0.38, 0.35, 0.42), bCit * 0.90);

        // Wet oil / rain-slicked puddles + wide reflective standing water in West Aquifer Basin!
        float puddleNoise = tNoise(vTWorld.xz * 0.085) * 0.65 + tNoise(vTWorld.xz * 0.24) * 0.35;
        float baseWet = smoothstep(0.60, 0.72, puddleNoise) * clamp(tW.z * 1.15 + tW.y * 0.55 + bAsh * 0.65, 0.0, 1.0);
        float aquiferWater = smoothstep(0.40, 0.60, puddleNoise) * bAq * 0.95;
        tWet = clamp(max(baseWet, aquiferWater), 0.0, 1.0) * (1.0 - smoothstep(0.05, 0.20, slope));
        tCol = mix(tCol, mix(tCol * 0.56, vec3(0.11, 0.20, 0.27), bAq * 0.68), tWet);

        // Subtle glowing volcanic magma cracks strictly on Dominion Citadel basalt bedrock
        float crackN = abs(tNoise(vTWorld.xz * 0.095) - 0.5) + abs(tNoise(vTWorld.xz * 0.23 + 4.1) - 0.5) * 0.45;
        tMagma = (1.0 - smoothstep(0.015, 0.058, crackN)) * bCit * (1.0 - tW.z) * (1.0 - smoothstep(0.15, 0.4, slope));
        diffuseColor.rgb *= tCol;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float mPulse = 0.85 + 0.15 * sin(uTime * 2.2 + vTWorld.x * 0.15);
        totalEmissiveRadiance += vec3(1.55, 0.28, 0.06) * tMagma * 0.95 * mPulse;`)
      .replace('#include <roughnessmap_fragment>', `
        vec3 tArm = texture2D(tRockArm, uvR).rgb * tW.x;
        if (tW.y > 0.01) tArm += texture2D(tMudArm, uvM).rgb * tW.y;
        if (tW.z > 0.01) tArm += texture2D(tAspArm, uvA).rgb * tW.z;
        float roughnessFactor = mix(clamp(tArm.g * 1.04, 0.50, 1.0), 0.14, tWet);
        diffuseColor.rgb *= mix(1.0, tArm.r, 0.78);`)
      .replace('vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;', `
        vec3 nSum = texture2D(normalMap, uvR).xyz * tW.x;
        if (tW.y > 0.01) nSum += texture2D(tMudN, uvM).xyz * tW.y;
        if (tW.z > 0.01) nSum += texture2D(tAspN, uvA).xyz * tW.z;
        vec3 nDetail = texture2D(normalMap, uvR * 3.7).xyz * 2.0 - 1.0;
        vec3 baseN = normalize((nSum * 2.0 - 1.0) + nDetail * 0.28);
        // Subtle animated wind ripples on standing water & rain puddles
        float ripX = sin(vTWorld.x * 2.8 + uTime * 2.1 + vTWorld.z * 0.7) * 0.035;
        float ripY = cos(vTWorld.z * 3.1 - uTime * 1.8 + vTWorld.x * 0.5) * 0.035;
        vec3 mapN = mix(baseN, normalize(vec3(ripX, ripY, 1.0)), tWet * 0.88);`);
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return { mesh, update(t: number) { uTime.value = t; } };
}
