import * as THREE from 'three';
import type { Assets, ModelName } from '../core/assets';
import type { Effects } from '../vfx/effects';
import { heightAt } from './terrain';
import { rng } from '../core/noise';
import { createObjectiveMarker } from '../vfx/objective';

export interface Collider { x: number; z: number; hx: number; hz: number; c: number; s: number; top: number; base: number }

/**
 * Tripo leaves texels it never saw (roofs, undersides) flat white with black seams; paint them as grimy metal/concrete.
 * With `dust`, instanced props get a dusty tint near their ground line (per-instance `instBase` terrain height).
 */
export interface MechScorchUniforms {
  uHits: { value: THREE.Vector4[] };
  uWear: { value: number };
}

export function repairTripoTexture(mat: THREE.MeshStandardMaterial, mode: 'prop' | 'mech' | 'city' = 'prop', dust = false, mechDust?: [number, number], scorch?: MechScorchUniforms) {
  if (mode === 'city') mat.aoMapIntensity = 0.6;
  mat.customProgramCacheKey = () => 'tripo-' + mode + (dust ? '-dust' : '') + (mechDust ? '-md' + mechDust.join(',') : '') + (scorch ? '-scorch' : '');
  mat.onBeforeCompile = (sh) => {
    if (scorch) {
      sh.uniforms.uHits = scorch.uHits;
      sh.uniforms.uWear = scorch.uWear;
    }
    if (dust) {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float instBase;\nvarying float vDHeight;')
        .replace('#include <worldpos_vertex>', /* glsl */ `#include <worldpos_vertex>
          {
            mat4 dm = modelMatrix;
            #ifdef USE_INSTANCING
              dm = modelMatrix * instanceMatrix;
            #endif
            vDHeight = (dm * vec4(transformed, 1.0)).y - instBase;
          }`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vDHeight;');
    }
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', mode === 'city' ? /* glsl */ `
      #ifdef USE_MAP
        diffuseColor *= texture2D(map, vMapUv);
      #endif
      #ifdef USE_AOMAP
        diffuseColor.rgb *= pow(texture2D(aoMap, vAoMapUv).r, 1.6);
      #endif
      ${dust ? 'diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.27, 0.21, 0.16), (1.0 - smoothstep(0.0, 1.6, vDHeight)) * 0.45);' : ''}` : /* glsl */ `
      #ifdef USE_MAP
        vec4 sampledDiffuseColor = texture2D(map, vMapUv);
        float tl = dot(sampledDiffuseColor.rgb, vec3(0.333));
        float tsat = max(sampledDiffuseColor.r, max(sampledDiffuseColor.g, sampledDiffuseColor.b)) - min(sampledDiffuseColor.r, min(sampledDiffuseColor.g, sampledDiffuseColor.b));
        float bad = max(smoothstep(${mode === 'prop' ? '0.45, 0.78' : '0.72, 0.94'}, tl) * 0.85, ${mode === 'prop' ? '1.0 - smoothstep(0.002, 0.008, tl)' : '0.0'}) * (1.0 - smoothstep(0.06, 0.2, tsat / max(tl, 0.05)));
        float gn = fract(sin(dot(floor(vMapUv * 512.0), vec2(12.9898, 78.233))) * 43758.5453);
        vec3 grime = vec3(0.32, 0.3, 0.27) * (0.72 + 0.38 * gn);
        sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, grime, bad);
        diffuseColor *= sampledDiffuseColor;
      #endif
      ${dust ? /* glsl */ `
        float dDust = (1.0 - smoothstep(0.0, 2.2, vDHeight)) * 0.5;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.27, 0.21, 0.16), dDust);` : ''}`);
    if (mode === 'mech') {
      // painted armour, not chrome: clamp the glossy/metal extremes Tripo bakes in
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = clamp(roughnessFactor * 1.15, 0.5, 0.95);')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n metalnessFactor = min(metalnessFactor, 0.55) * 0.75;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float rimF = pow(clamp(1.0 - clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0), 1e-4, 1.0), 3.4);
        totalEmissiveRadiance += vec3(0.75, 0.65, 0.52) * rimF * 0.13;`);
      if (mechDust) {
        // dust and dried mud climbing the feet and shins (bind-pose height, so it sticks to the armour while walking)
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vMDust;')
          .replace('#include <begin_vertex>', `#include <begin_vertex>\n vMDust = 1.0 - smoothstep(${mechDust[0].toFixed(4)}, ${mechDust[1].toFixed(4)}, position.y);`);
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vMDust;')
          .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = mix(roughnessFactor, 1.0, vMDust * 0.8);');
        sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.45 + vec3(0.2, 0.15, 0.1), vMDust * 0.7);');
      }
      if (scorch) {
        // Subtle, tight, realistic localized bullet/laser scorch craters + faint cooling ember edge
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vLocalHit;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\n vLocalHit = position;');
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform vec4 uHits[4];\nuniform float uWear;\nvarying vec3 vLocalHit;')
          .replace('#include <color_fragment>', `#include <color_fragment>
            float scorchMask = 0.0;
            float moltenGlow = 0.0;
            for (int hi = 0; hi < 4; hi++) {
              float hw = uHits[hi].w;
              if (hw > 0.001) {
                float hd = length(vLocalHit - uHits[hi].xyz);
                float burn = 1.0 - smoothstep(0.03, 0.11, hd);
                scorchMask = max(scorchMask, burn);
                float heat = clamp(hw - 0.18, 0.0, 1.0);
                float ring = (1.0 - smoothstep(0.015, 0.075, hd)) * heat;
                moltenGlow = max(moltenGlow, ring);
              }
            }
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.08, 0.075, 0.07), clamp(scorchMask * 0.65 + uWear * 0.18, 0.0, 0.72));`)
          .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
            totalEmissiveRadiance += vec3(2.4, 0.68, 0.14) * moltenGlow * 0.85;`);
      }
    }
  };
}

/** Procedural Blender city kit (models/buildings.glb), studio kit (world_kit.glb), and 4-biome landmark kit (biome_kit.glb). */
export const KIT = ['bld_block_a', 'bld_block_b', 'bld_tower_c', 'bld_block_c', 'bld_shops'] as const;
export const LANDMARKS = ['lm_spire', 'lm_tank', 'lm_tank_broken', 'lm_piperack', 'lm_overpass', 'lm_hall'] as const;
export const WORLD_KIT = ['pylon_tower', 'prop_bunker', 'prop_radar_van', 'prop_cargo_rack', 'prop_blast_wall', 'prop_pipe_manifold', 'prop_flood_tower'] as const;
export const BIOME_KIT = ['bio_aquifer_dam', 'bio_pipe_arch', 'bio_canyon_arch', 'bio_silo_cluster', 'bio_reactor_core', 'bio_citadel_wall', 'bio_basalt_spire'] as const;
export type KitName = (typeof KIT)[number] | (typeof LANDMARKS)[number] | (typeof WORLD_KIT)[number] | (typeof BIOME_KIT)[number];
export type PropName = ModelName | KitName;
const isBuildingKit = (n: PropName) => (KIT as readonly string[]).includes(n) || (LANDMARKS as readonly string[]).includes(n);
const isWorldKit = (n: PropName) => (WORLD_KIT as readonly string[]).includes(n);
const isBiomeKit = (n: PropName) => (BIOME_KIT as readonly string[]).includes(n);
const isKit = (n: PropName): n is KitName => isBuildingKit(n) || isWorldKit(n) || isBiomeKit(n);
/** Building, world-kit & biome-kit footprints (x, z) in real metres. */
const KIT_FOOT: Record<KitName, [number, number]> = {
  bld_block_a: [25.6, 12], bld_block_b: [21.6, 11], bld_tower_c: [23.6, 14.4], bld_block_c: [16.5, 16], bld_shops: [32, 10], lm_hall: [48, 26],
  lm_spire: [30, 30], lm_tank: [19, 19], lm_tank_broken: [19, 19], lm_piperack: [44, 5.2], lm_overpass: [120, 14],
  pylon_tower: [10, 10], prop_bunker: [10.4, 8.4], prop_radar_van: [5.4, 7.6], prop_cargo_rack: [5.8, 4.0], prop_blast_wall: [8.4, 2.5], prop_pipe_manifold: [7.4, 4.6], prop_flood_tower: [3.2, 3.6],
  bio_aquifer_dam: [44, 15], bio_pipe_arch: [39, 7], bio_canyon_arch: [36, 12], bio_silo_cluster: [25, 19],
  bio_reactor_core: [18, 18], bio_citadel_wall: [40, 14], bio_basalt_spire: [14, 14],
};

const SIZES: Partial<Record<PropName, { size: number; byHeight?: boolean; sink?: number; shadow?: boolean }>> = {
  highway_ruin: { size: 36, sink: 0.6, shadow: true },
  container: { size: 11.5, sink: 0.15, shadow: true },
  wrecked_car: { size: 4.5, sink: 0.12, shadow: false },
  jersey_barrier: { size: 3.4, sink: 0.08, shadow: false },
  sandbags: { size: 4.2, sink: 0.1, shadow: false },
  mech_wreck: { size: 11, sink: 0.7, shadow: true },
  tank_wreck: { size: 9.2, sink: 0.35, shadow: true },
  bld_block_a: { size: 1, sink: 0.25, shadow: true },
  bld_block_b: { size: 1, sink: 0.25, shadow: true },
  bld_tower_c: { size: 1, sink: 0.25, shadow: true },
  bld_block_c: { size: 1, sink: 0.25, shadow: true },
  bld_shops: { size: 1, sink: 0.25, shadow: true },
  lm_hall: { size: 1, sink: 0.25, shadow: true },
  lm_spire: { size: 1, sink: 0.3, shadow: true },
  lm_tank: { size: 1, sink: 0.3, shadow: true },
  lm_tank_broken: { size: 1, sink: 0.3, shadow: true },
  lm_piperack: { size: 1, sink: 0.2, shadow: true },
  lm_overpass: { size: 1, sink: 0.2, shadow: true },
  pylon_tower: { size: 1, sink: 0.4, shadow: true },
  prop_bunker: { size: 1, sink: 0.25, shadow: true },
  prop_radar_van: { size: 1, sink: 0.15, shadow: true },
  prop_cargo_rack: { size: 1, sink: 0.12, shadow: true },
  prop_blast_wall: { size: 1, sink: 0.18, shadow: true },
  prop_pipe_manifold: { size: 1, sink: 0.18, shadow: true },
  prop_flood_tower: { size: 1, sink: 0.15, shadow: false },
  bio_aquifer_dam: { size: 1, sink: 0.6, shadow: true },
  bio_pipe_arch: { size: 1, sink: 0.4, shadow: true },
  bio_canyon_arch: { size: 1, sink: 1.2, shadow: true },
  bio_silo_cluster: { size: 1, sink: 0.4, shadow: true },
  bio_reactor_core: { size: 1, sink: 0.5, shadow: true },
  bio_citadel_wall: { size: 1, sink: 0.8, shadow: true },
  bio_basalt_spire: { size: 1, sink: 1.6, shadow: true },
};

const PALETTES: Partial<Record<PropName, number[]>> = {
  highway_ruin: [0x9a9288, 0x888179],
  container: [0xc46438, 0x456078, 0x5c6e4e, 0x8d4a3a, 0x9c8248],
  wrecked_car: [0xb4a494, 0x8c827a, 0x9c7264],
  jersey_barrier: [0xada498, 0x999186],
  sandbags: [0xb4a790, 0xa39580],
  mech_wreck: [0x9c948c],
  tank_wreck: [0xa0988e],
  bld_block_a: [0x9c978f, 0x928d86, 0xa39b90, 0x8a8681],
  bld_block_b: [0xa39b93, 0x968f88],
  bld_tower_c: [0x9a958e, 0x8f8a84],
  bld_block_c: [0xa8a29a, 0x9d9890, 0xb0a596],
  bld_shops: [0xa49d95, 0x9a938b],
  lm_hall: [0xa39d96, 0x958f88],
};

interface Placement { mat: THREE.Matrix4; color: number; base: number; cast: boolean }
interface Meta { meshes: THREE.Mesh[]; scale: number; size: THREE.Vector3; center: THREE.Vector3; minY: number; kit: boolean }

export class Level {
  readonly group = new THREE.Group();
  readonly colliders: Collider[] = [];
  private grid = new Map<number, Collider[]>();
  private static readonly CELL = 24;
  private beacons: THREE.MeshBasicMaterial[] = [];
  private bannerMats: THREE.ShaderMaterial[] = [];
  private waypointMesh?: THREE.Group;
  private objective?: ReturnType<typeof createObjectiveMarker>;
  private batches = new Map<PropName, Placement[]>();
  private meta = new Map<PropName, Meta>();

  constructor(private assets: Assets, private fx: Effects) {}

  private cellKey(cx: number, cz: number) { return ((cx + 512) << 10) | (cz + 512); }

  private buildGrid() {
    this.grid.clear();
    const C = Level.CELL;
    for (const col of this.colliders) {
      const r = Math.hypot(col.hx, col.hz) + 6;
      const x0 = Math.floor((col.x - r) / C), x1 = Math.floor((col.x + r) / C);
      const z0 = Math.floor((col.z - r) / C), z1 = Math.floor((col.z + r) / C);
      for (let cx = x0; cx <= x1; cx++) {
        for (let cz = z0; cz <= z1; cz++) {
          const k = this.cellKey(cx, cz);
          let arr = this.grid.get(k);
          if (!arr) { arr = []; this.grid.set(k, arr); }
          arr.push(col);
        }
      }
    }
  }

  private getMeta(name: PropName) {
    let m = this.meta.get(name);
    if (m) return m;
    const root = isBuildingKit(name)
      ? this.assets.get('buildings')?.scene.getObjectByName(name)
      : isWorldKit(name)
        ? this.assets.get('world_kit')?.scene.getObjectByName(name)
        : isBiomeKit(name)
          ? this.assets.get('biome_kit')?.scene.getObjectByName(name)
          : this.assets.get(name as ModelName)?.scene;
    if (!root) return undefined;
    root.updateMatrixWorld(true);
    const meshes: THREE.Mesh[] = [];
    root.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
    if (!meshes.length) return undefined;
    const kit = isKit(name);
    const box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
    if (kit) { const [fx, fz] = KIT_FOOT[name]; size.set(fx, size.y, fz); center.set(0, 0, 0); }
    // keep each part's full glTF transform (meshopt quantization stores its dequantize scale on the nodes);
    // kit variants all sit at the origin of buildings.glb
    for (const me of meshes) me.userData.rel = me.matrixWorld.clone();
    const cfg = SIZES[name] ?? { size: 5 };
    const ref = cfg.byHeight ? size.y : Math.max(size.x, size.z);
    m = { meshes, scale: kit ? 1 : cfg.size / ref, size, center, minY: kit ? 0 : box.min.y, kit };
    this.meta.set(name, m);
    return m;
  }

  /** Queue an asset instance (compiled into banded InstancedMeshes per asset part in `flush`). */
  place(name: PropName, x: number, z: number, yaw: number, scaleMul = 1, collide = true, color?: number, sinkExtra = 0, cast = true) {
    const m = this.getMeta(name);
    if (!m) return;
    const s = m.scale * scaleMul;
    const hx = (m.size.x * s) / 2, hz = (m.size.z * s) / 2;
    // lowest terrain under the footprint (corners, edge midpoints, centre) so no side ever floats
    let gh = Infinity;
    const c = Math.cos(yaw), sn = Math.sin(yaw);
    for (const fx of [-0.95, 0, 0.95]) for (const fz of [-0.95, 0, 0.95]) {
      const dx = hx * fx, dz = hz * fz;
      gh = Math.min(gh, heightAt(x + dx * c + dz * sn, z - dx * sn + dz * c));
    }
    const sink = (SIZES[name]?.sink ?? 0.1) + sinkExtra;
    // root(x, gh-sink, z) * rotY(yaw) * offset * scale; each part's own transform is applied in flush
    const mWorld = new THREE.Matrix4().makeTranslation(x, gh - sink, z)
      .multiply(new THREE.Matrix4().makeRotationY(yaw))
      .multiply(new THREE.Matrix4().makeTranslation(-m.center.x * s, -m.minY * s, -m.center.z * s))
      .multiply(new THREE.Matrix4().makeScale(s, s, s));
    const pal = PALETTES[name] ?? [0xffffff];
    const col = color ?? pal[Math.abs(Math.round(x * 7 + z * 13)) % pal.length];
    if (!this.batches.has(name)) this.batches.set(name, []);
    this.batches.get(name)!.push({ mat: mWorld, color: col, base: gh, cast });
    if (collide) {
      this.colliders.push({ x, z, hx: hx * (m.kit ? 1 : 0.88), hz: hz * (m.kit ? 1 : 0.88), c: Math.cos(yaw), s: Math.sin(yaw), top: gh + m.size.y * s, base: gh - 2 });
    }
  }

  private flush() {
    const col = new THREE.Color();
    const tmp = new THREE.Matrix4();
    for (const [name, list] of this.batches) {
      const m = this.getMeta(name)!;
      const cast = SIZES[name]?.shadow ?? false;
      // split into 80 m bands along the valley so the camera and the player-following shadow frustum cull whole bands
      const bands = new Map<number, Placement[]>();
      for (const p of list) {
        // kit buildings: fewer, bigger bands (many parts each); shadowless skyline in a single band
        const b = p.cast ? Math.floor(p.mat.elements[14] / (m.kit ? 140 : 80)) : 1000;
        if (!bands.has(b)) bands.set(b, []);
        bands.get(b)!.push(p);
      }
      for (const part of m.meshes) {
        const srcMat = (part.material as THREE.MeshStandardMaterial).clone();
        if (m.kit) {
          if (/glow/.test(srcMat.name)) {
            srcMat.emissiveIntensity = 1.6;
          } else {
            srcMat.envMapIntensity = /dark|obsidian|blue_stl|copper/.test(srcMat.name) ? 0.92 : 0.60;
            if (srcMat.normalMap) srcMat.normalScale.set(1.35, 1.35);
            repairTripoTexture(srcMat, 'city', true);
          }
        } else {
          srcMat.envMapIntensity = 0.55;
          srcMat.metalness = Math.min(srcMat.metalness, 0.35);
          srcMat.roughness = Math.max(srcMat.roughness, 0.8);
          repairTripoTexture(srcMat, 'prop', true);
        }
        const src = part.geometry, rel = part.userData.rel as THREE.Matrix4;
        for (const band of bands.values()) {
          const geo = new THREE.BufferGeometry();
          for (const [k, a] of Object.entries(src.attributes)) geo.setAttribute(k, a);
          geo.setIndex(src.index);
          geo.setAttribute('instBase', new THREE.InstancedBufferAttribute(new Float32Array(band.map((p) => p.base)), 1));
          const im = new THREE.InstancedMesh(geo, srcMat, band.length);
          im.castShadow = cast && band[0].cast && !/dark|fire|shutter/.test(srcMat.name);
          im.receiveShadow = true;
          for (let i = 0; i < band.length; i++) {
            im.setMatrixAt(i, tmp.multiplyMatrices(band[i].mat, rel));
            im.setColorAt(i, col.setHex(band[i].color));
          }
          im.instanceMatrix.needsUpdate = true;
          if (im.instanceColor) im.instanceColor.needsUpdate = true;
          im.computeBoundingSphere();
          this.group.add(im);
        }
      }
    }
    this.batches.clear();
  }

  /** Overhead sagging catenary power cables slung between highway transmission pylons. */
  private addPowerCables(pairs: [THREE.Vector3, THREE.Vector3][]) {
    const pos: number[] = [];
    const segs = 14;
    for (const [a, b] of pairs) {
      for (const hOff of [25.5, 33.0]) {
        for (const lat of [-5.2, 5.2]) {
          const perp = new THREE.Vector3(-(b.z - a.z), 0, b.x - a.x).normalize().multiplyScalar(lat);
          const p0 = a.clone().add(perp); p0.y = heightAt(p0.x, p0.z) + hOff;
          const p1 = b.clone().add(perp); p1.y = heightAt(p1.x, p1.z) + hOff;
          const sag = Math.min(9, p0.distanceTo(p1) * 0.065);
          for (let i = 0; i < segs; i++) {
            const t0 = i / segs, t1 = (i + 1) / segs;
            const q0 = p0.clone().lerp(p1, t0); q0.y -= Math.sin(t0 * Math.PI) * sag;
            const q1 = p0.clone().lerp(p1, t1); q1.y -= Math.sin(t1 * Math.PI) * sag;
            pos.push(q0.x, q0.y, q0.z, q1.x, q1.y, q1.z);
          }
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x1a1918, transparent: true, opacity: 0.72 }));
    this.group.add(lines);
  }

  /** Wind-torn faction banners (Compact amber / Dominion crimson) animated in GPU vertex shader. */
  private addWindBanner(x: number, z: number, height: number, yaw: number, colorHex: number, stripeHex: number) {
    const y = heightAt(x, z);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x3b3835, roughness: 0.7, metalness: 0.65 });
    const grp = new THREE.Group();
    grp.position.set(x, y, z); grp.rotation.y = yaw;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, height, 6), poleMat);
    pole.position.y = height * 0.5;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 3.6), poleMat);
    arm.position.set(0, height - 0.3, 1.7);
    grp.add(pole, arm);

    const clothGeo = new THREE.PlaneGeometry(3.2, 6.2, 8, 12);
    clothGeo.translate(0, -3.1, 0);
    const mat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uSeed: { value: x * 0.13 + z * 0.07 }, uCol: { value: new THREE.Color(colorHex) }, uStripe: { value: new THREE.Color(stripeHex) } },
      vertexShader: /* glsl */ `
        uniform float uTime; uniform float uSeed;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec3 p = position;
          float hang = 1.0 - uv.y;
          float wave = sin(uTime * 5.2 + hang * 6.0 + uSeed) * 0.55 * hang + sin(uTime * 11.0 + uv.x * 5.0 + uSeed) * 0.16 * hang;
          p.z += wave;
          p.x += sin(uTime * 3.8 + hang * 4.0 + uSeed) * 0.25 * hang;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uCol; uniform vec3 uStripe;
        varying vec2 vUv;
        void main() {
          // Tattered bottom edge cutout
          float tear = 0.08 + 0.12 * sin(vUv.x * 23.0) * sin(vUv.x * 7.0);
          if (vUv.y < tear) discard;
          float stripe = step(0.42, vUv.x) * step(vUv.x, 0.58) + step(0.76, vUv.y) * step(vUv.y, 0.84);
          vec3 c = mix(uCol, uStripe, clamp(stripe, 0.0, 1.0));
          // Weathered soot toward the bottom
          c *= mix(0.42, 0.95, vUv.y);
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    const cloth = new THREE.Mesh(clothGeo, mat);
    cloth.position.set(0, height - 0.35, 1.75);
    cloth.rotation.y = Math.PI * 0.5;
    grp.add(cloth);
    this.bannerMats.push(mat);
    this.group.add(grp);
  }
  /** Elevated highway across the avenue (story "overpass"): mechs walk under the deck, pillars and abutment collide. */
  private addOverpass(x: number, z: number) {
    this.place('lm_overpass', x, z, 0, 1, false);
    const gh = this.batches.get('lm_overpass')!.at(-1)!.base;
    const box = (cx: number, hx: number, hz: number, base: number, top: number) => this.colliders.push({ x: x + cx, z, hx, hz, c: 1, s: 0, top: gh + top, base: gh + base });
    for (const px of [-36, -12, 12, 36]) box(px, 1.5, 1.7, -2, 12);
    box(-63, 3, 7.5, -2, 15);
    box(-12, 48, 7, 11.6, 16);
  }

  /** City-kit block facing the avenue (front facade +Z in model space), variant cycling with the index. */
  private placeBlock(x: number, z: number, yaw: number, i: number) {
    const face = (x < 0 ? Math.PI / 2 : -Math.PI / 2) + Math.sin(yaw * 3.7) * 0.12;
    this.place(KIT[i % KIT.length], x, z, face);
  }

  /** Procedural tall military comms/radar tower with blinking HDR red aviation beacon. */
  private addCommsTower(x: number, z: number, height = 52) {
    const y = heightAt(x, z);
    const g = new THREE.Group();
    g.position.set(x, y, z);
    const steel = new THREE.MeshStandardMaterial({ color: 0x3b3835, roughness: 0.7, metalness: 0.65 });
    const base = new THREE.Mesh(new THREE.BoxGeometry(8, 5, 8), new THREE.MeshStandardMaterial({ color: 0x5c5650, roughness: 0.9 }));
    base.position.y = 2.5; base.castShadow = true; base.receiveShadow = true; g.add(base);
    // 4 tapered lattice legs
    const legGeo = new THREE.CylinderGeometry(0.28, 0.45, height, 5);
    for (const [lx, lz] of [[-2.4, -2.4], [2.4, -2.4], [-2.4, 2.4], [2.4, 2.4]]) {
      const leg = new THREE.Mesh(legGeo, steel);
      leg.position.set(lx * 0.55, height * 0.5 + 3, lz * 0.55);
      leg.rotation.set(lz * 0.022, 0, -lx * 0.022);
      g.add(leg);
    }
    // Cross-arms & radar dish
    const deck = new THREE.Mesh(new THREE.BoxGeometry(6, 0.8, 6), steel); deck.position.y = height * 0.78; g.add(deck);
    const dish = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 0.6, 1.8, 12), steel);
    dish.position.set(0, height * 0.84, 2.6); dish.rotation.x = Math.PI * 0.42; g.add(dish);
    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.2, 12, 6), steel); spire.position.y = height + 6; g.add(spire);
    // Blinking HDR beacon
    const bMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff2a14).multiplyScalar(3.5), toneMapped: false });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.75, 8, 8), bMat);
    bulb.position.y = height + 12; g.add(bulb);
    this.beacons.push(bMat);
    this.group.add(g);
    this.colliders.push({ x, z, hx: 4.5, hz: 4.5, c: 1, s: 0, top: y + height, base: y });
  }

  /** Procedural street floodlight mast with warm HDR amber lamp (slim profile, offset cleanly from chase cam). */
  private addStreetlight(x: number, z: number, yaw: number) {
    const y = heightAt(x, z);
    const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = yaw;
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x454340, metalness: 0.7, roughness: 0.6 });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.17, 13.5, 6), poleMat); pole.position.y = 6.75; g.add(pole);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 2.8), poleMat); arm.position.set(0, 13.3, 1.3); g.add(arm);
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.18, 0.5), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffb454).multiplyScalar(2.8), toneMapped: false }));
    lamp.position.set(0, 13.15, 2.5); g.add(lamp);
    g.updateMatrixWorld(true);
    if (Math.abs(x * 7 + z) % 3 < 1) this.fx.sparkPts.push(lamp.getWorldPosition(new THREE.Vector3()));
    this.group.add(g);
  }

  build() {
    const R = rng(2027);

    // === ZONE 1: DROP ZONE & HIGHWAY CHECKPOINT (z: 295 -> 95) ===
    // Keep Drop Zone (0, 290) completely clear of obstacles!
    this.addOverpass(-2, 196);
    this.place('highway_ruin', -28, 225, 0.35, 1.05);
    this.place('highway_ruin', 32, 165, -2.5, 1.1);
    this.place('mech_wreck', -24, 245, 1.1);
    this.place('tank_wreck', 26, 200, -0.7);
    // Outpost checkpoint cover + new Angelo battlefield props (bunkers, blast walls, cargo skids, grounded floodlight masts)
    this.place('prop_bunker', -22, 232, 0.28); this.place('prop_bunker', 24, 152, -0.32);
    this.place('prop_blast_wall', -15, 214, 0.18); this.place('prop_blast_wall', 16, 184, -0.22);
    this.place('prop_cargo_rack', -24, 154, 0.35); this.place('prop_cargo_rack', 20, 224, -0.45);
    this.place('prop_flood_tower', -19, 250, 0.85); this.place('prop_flood_tower', 20, 166, -1.1);
    this.place('sandbags', -14, 150, 0.2); this.place('sandbags', 15, 146, -0.25);
    this.place('jersey_barrier', -11, 210, 0.1); this.place('jersey_barrier', -11, 206, 0.15);
    this.place('jersey_barrier', 12, 185, -0.1); this.place('jersey_barrier', 12, 181, -0.15);
    this.place('container', -22, 172, 0.18); this.place('container', 24, 136, -0.35);
    this.place('wrecked_car', 11, 238, 0.6); this.place('wrecked_car', -13, 192, -0.4); this.place('wrecked_car', 14, 122, 1.1);
    // Flanking ruined buildings pushed comfortably wide of the (0, 290) hot-drop camera corridor so nothing ever blocks the view!
    const z1Buildings: [number, number, number, number, number][] = [
      [-68, 258, 0.1, 0.95, 2], [68, 254, 1.6, 1.1, 0],
      [-58, 200, 3.1, 1.25, 0], [60, 195, -1.5, 0.85, 4],
      [-48, 140, 1.5, 1.05, 1], [54, 130, 0.0, 1.3, 0],
    ];
    z1Buildings.forEach(([x, z, yaw], i) => this.placeBlock(x, z, yaw, i));

    // === ZONE 2: INDUSTRIAL REFINERY DISTRICT (z: 95 -> -105) ===
    this.place('lm_hall', -64, 35, 1.45);
    this.place('lm_hall', 70, -25, -1.55);
    this.place('highway_ruin', -34, -40, 2.2, 1.15);
    this.place('mech_wreck', 38, 20, 0.4);
    this.place('tank_wreck', -32, -15, 2.3);
    // Tactical container yards & industrial refinery dressing (cover for mech-vs-mech scout ambush)
    this.place('prop_pipe_manifold', -36, 52, 0.15); this.place('prop_pipe_manifold', 38, -18, 1.4);
    this.place('prop_bunker', -34, -62, 0.5); this.place('prop_cargo_rack', 24, 52, -0.3);
    this.place('prop_blast_wall', 22, -62, -0.35); this.place('prop_flood_tower', -26, 22, 1.2);
    this.place('prop_flood_tower', 34, -66, -1.4);
    this.place('container', -24, 62, 0.12); this.place('container', -22, 48, 1.65);
    this.place('container', 26, 5, -0.1); this.place('container', 36, -45, 0.4);
    this.place('container', -26, -75, -0.3);
    this.place('sandbags', -8, 72, 0.15); this.place('sandbags', 16, -55, -0.2);
    this.place('jersey_barrier', 16, 40, 0.05); this.place('jersey_barrier', -15, -35, 0.2);
    this.place('wrecked_car', -12, 82, 0.9); this.place('wrecked_car', 18, -12, -0.8); this.place('wrecked_car', -16, -88, 0.3);
    const z2Buildings: [number, number, number, number, number][] = [
      [-55, 85, 0.0, 1.15, 0], [54, 78, 1.57, 0.9, 3],
      [-58, -85, 3.14, 1.2, 0], [60, -80, -1.5, 1.0, 2],
    ];
    z2Buildings.forEach(([x, z, yaw], i) => this.placeBlock(x, z, yaw, i + 1));

    // === ZONE 3: KESSEL COMMS PLAZA — BOSS ARENA (center: 22, -210, radius ~65m) ===
    // Open circular combat bowl with 6 spaced cover clusters and dramatic landmarks framing the horizon!
    this.addCommsTower(22, -290, 58);
    this.addCommsTower(-55, -260, 44);
    this.place('lm_hall', 94, -225, -0.45);
    this.place('lm_hall', -54, -205, 1.15);
    this.place('highway_ruin', -16, -150, 1.9, 1.15);
    // 6 tactical cover pieces + perimeter bunkers & grounded floodlights around the boss arena
    this.place('prop_bunker', -22, -242, 0.55); this.place('prop_bunker', 68, -238, -0.55);
    this.place('prop_radar_van', 24, -264, 0.15); this.place('prop_blast_wall', -4, -184, 0.3);
    this.place('prop_blast_wall', 48, -182, -0.35); this.place('prop_flood_tower', -18, -196, 1.0);
    this.place('prop_flood_tower', 64, -206, -1.1);
    this.place('container', -14, -205, 0.6);
    this.place('container', 58, -198, -0.5);
    this.place('container', 56, -245, 1.2);
    this.place('tank_wreck', 4, -172, 2.6);
    this.place('mech_wreck', 54, -165, -1.1);
    this.place('sandbags', 22, -162, 0.05);
    // Ring of distant ruins behind the arena
    const z3Buildings: [number, number, number, number, number][] = [
      [-45, -285, 0.5, 1.3, 0], [82, -285, -0.4, 1.25, 0], [104, -170, 1.6, 1.1, 2], [-72, -145, 0.2, 1.0, 3],
    ];
    z3Buildings.forEach(([x, z, yaw], i) => this.placeBlock(x, z, yaw, i + 2));

    // === NEW SECTOR 2: EAST RAIL YARD / DOMINION RELAY OUTPOST (x: 70..165, z: 15..125) ===
    this.addCommsTower(154, 64, 48);
    this.place('lm_hall', 142, 118, 0.2);
    this.place('lm_hall', 152, 14, -0.35);
    this.place('prop_radar_van', 136, 94, -0.65); this.place('prop_bunker', 76, 82, 0.45);
    this.place('prop_cargo_rack', 116, 46, 0.25); this.place('prop_blast_wall', 82, 62, 0.85);
    this.place('prop_flood_tower', 124, 86, -2.1);
    this.place('container', 86, 86, 0.25); this.place('container', 96, 38, -0.4);
    this.place('container', 124, 66, 1.4); this.place('container', 112, 92, -1.1);
    this.place('tank_wreck', 74, 58, 0.8); this.place('mech_wreck', 132, 42, -0.9);
    this.place('sandbags', 80, 102, 0.3); this.place('sandbags', 118, 28, -0.2);
    this.place('jersey_barrier', 64, 96, 1.5); this.place('jersey_barrier', 64, 102, 1.55);
    this.place('wrecked_car', 92, 114, 0.4); this.place('wrecked_car', 138, 82, 1.2);

    // Streetlight masts along the main avenue (offset cleanly to avoid blocking chase camera)
    for (const [x, z, yaw] of [[-16, 255, Math.PI / 2], [16, 215, -Math.PI / 2], [-16, 165, Math.PI / 2], [18, 105, -Math.PI / 2], [-15, 45, Math.PI / 2], [26, -15, -Math.PI / 2], [-2, -75, Math.PI / 2], [38, -135, -Math.PI / 2]]) {
      this.addStreetlight(x, z, yaw);
    }

    // Second row of blocks behind the avenue frontage so the city reads dense from the street
    const back: [number, number][] = [[-104, 244], [104, 228], [-96, 170], [94, 165], [-84, 95], [-90, -110], [92, -120], [-80, -250], [-24, -330], [176, 88], [174, 42]];
    back.forEach(([x, z], i) => this.placeBlock(x, z, i * 1.7, i + 3));

    // =========================================================================
    // DISTINCT BIOME ZONES — CHAPTERS 3–5 (SECTORS 6–10) WITH BESPOKE BLENDER LANDMARKS
    // =========================================================================

    // --- BIOME 2 · SECTOR 6: WEST AQUIFER BASIN (-175, -175) — Flooded Hydroelectric Canyon ---
    // Twin colossal hydroelectric cooling dam walls + overhead pipeline gantry arches + water spires
    this.place('bio_aquifer_dam', -176, -242, 0.05, 1.15);
    this.place('bio_aquifer_dam', -238, -176, Math.PI * 0.52, 1.05);
    this.place('bio_pipe_arch', -144, -178, Math.PI * 0.5, 1.0, false); // walk right underneath!
    this.place('bio_pipe_arch', -178, -140, 0.08, 1.0, false);
    this.place('lm_spire', -222, -218, 0.6);
    this.place('lm_spire', -132, -238, 1.8);
    for (const [n, x, z, yaw] of [
      ['lm_tank', -216, -138, 0.2], ['lm_tank_broken', -142, -212, 1.1],
      ['lm_piperack', -196, -218, 0.3],
    ] as [KitName, number, number, number][]) this.place(n, x, z, yaw);
    this.place('prop_pipe_manifold', -164, -214, 0.12); this.place('prop_pipe_manifold', -208, -172, 1.55);
    this.place('prop_bunker', -196, -148, 2.6); this.place('prop_flood_tower', -154, -192, -0.9);
    this.place('prop_cargo_rack', -152, -142, 0.6);
    this.place('container', -156, -158, 0.5); this.place('container', -194, -188, -0.7);
    this.place('tank_wreck', -164, -196, 1.2); this.place('mech_wreck', -192, -156, -0.4);
    this.place('sandbags', -176, -150, 0.1);
    this.addWindBanner(-152, -162, 16, 0.4, 0x1e4c62, 0x7fe3ff);

    // --- BIOME 3A · SECTOR 7: SHATTERED VIADUCT (-230, -20) — Terracotta Red Sandstone Canyon ---
    // Monumental fractured sandstone canyon rock arches + collapsed highway girders (zero generic city blocks!)
    this.place('bio_canyon_arch', -230, -54, 0.08, 1.2, false);
    this.place('bio_canyon_arch', -234, 24, -0.14, 1.15, false);
    this.place('bio_canyon_arch', -276, -14, Math.PI * 0.48, 1.1, false);
    this.place('bio_canyon_arch', -184, -18, -Math.PI * 0.46, 1.05, false);
    this.place('highway_ruin', -254, 26, 0.85, 1.15);
    this.place('highway_ruin', -198, -8, -1.9, 1.1);
    this.place('prop_bunker', -248, 12, 0.6); this.place('prop_blast_wall', -216, -40, 0.25);
    this.place('prop_cargo_rack', -244, -26, -0.4); this.place('prop_flood_tower', -214, 18, -1.6);
    this.place('container', -218, -28, 0.2); this.place('container', -244, -6, 1.3);
    this.place('container', -222, 16, -0.5); this.place('tank_wreck', -246, -34, 2.1);
    this.place('mech_wreck', -208, 4, -1.2); this.place('jersey_barrier', -232, 28, 0.1);

    // --- BIOME 3B · SECTOR 8: ASHEN FUEL DEPOT (-165, 165) — Charred Cryo-Sphere Refinery ---
    // 3 colossal pressurized twin-sphere cryo-refinery silo clusters + overhead fuel pipe arches
    this.place('bio_silo_cluster', -210, 146, 0.45, 1.1);
    this.place('bio_silo_cluster', -126, 198, -0.8, 1.1);
    this.place('bio_silo_cluster', -204, 212, 1.65, 1.05);
    this.place('bio_pipe_arch', -164, 134, 0.05, 1.05, false);
    this.place('bio_pipe_arch', -132, 166, Math.PI * 0.5, 1.0, false);
    this.place('lm_hall', -232, 178, 1.55);
    this.place('lm_tank_broken', -154, 224, 1.4);
    this.place('prop_pipe_manifold', -182, 146, 0.35); this.place('prop_pipe_manifold', -144, 192, -0.8);
    this.place('prop_bunker', -138, 152, -2.2); this.place('prop_cargo_rack', -192, 184, 0.7);
    this.place('prop_flood_tower', -168, 198, 3.0);
    this.place('container', -154, 162, 0.3); this.place('container', -182, 174, -0.4);
    this.place('tank_wreck', -148, 184, 1.8); this.place('mech_wreck', -186, 148, 0.5);
    this.addWindBanner(-144, 152, 16, -0.6, 0x621814, 0x1c181a);

    // --- BIOME 4A · SECTOR 9: SUNKEN REACTOR YARD (205, -145) — Dominion Storm Power Grid ---
    // 4 towering hexagonal violet-cyan plasma capacitor spires + fortified walls
    this.place('bio_reactor_core', 168, -124, 0.3, 1.05);
    this.place('bio_reactor_core', 244, -126, 1.1, 1.05);
    this.place('bio_reactor_core', 176, -184, 2.2, 1.1);
    this.place('bio_reactor_core', 248, -182, -0.6, 1.1);
    this.place('bio_citadel_wall', 268, -152, -Math.PI * 0.5, 0.95);
    this.place('bio_pipe_arch', 206, -108, 0.05, 1.05, false);
    this.addCommsTower(258, -110, 52);
    this.addCommsTower(164, -196, 48);
    this.place('prop_radar_van', 238, -148, -1.3); this.place('prop_bunker', 180, -144, 1.4);
    this.place('prop_blast_wall', 216, -124, -0.2); this.place('prop_cargo_rack', 194, -172, 0.45);
    this.place('prop_flood_tower', 232, -168, -2.4);
    this.place('container', 190, -134, 0.4); this.place('container', 224, -156, -0.6);
    this.place('container', 202, -168, 1.2); this.place('tank_wreck', 228, -122, 2.4);
    this.place('mech_wreck', 184, -162, -0.8); this.place('sandbags', 206, -124, 0.1);
    this.addWindBanner(186, -124, 17, 0.4, 0x621814, 0x1c181a);
    this.addWindBanner(234, -168, 17, -0.4, 0x621814, 0x1c181a);

    // --- BIOME 4B · SECTOR 10: DOMINION CITADEL (245, -275) — Volcanic Obsidian Fortress Arena ---
    // Brutalist sloped obsidian bastion walls + jagged volcanic basalt monolith spires + plasma cores (ZERO apartment blocks!)
    this.place('bio_citadel_wall', 245, -338, 0.0, 1.25);
    this.place('bio_citadel_wall', 310, -284, -Math.PI * 0.48, 1.15);
    this.place('bio_citadel_wall', 180, -284, Math.PI * 0.48, 1.15);
    this.place('bio_citadel_wall', 298, -226, -Math.PI * 0.72, 0.95);
    this.place('bio_citadel_wall', 192, -226, Math.PI * 0.72, 0.95);
    this.place('bio_basalt_spire', 208, -328, 0.5, 1.25);
    this.place('bio_basalt_spire', 284, -328, 2.1, 1.3);
    this.place('bio_basalt_spire', 322, -242, 1.2, 1.15);
    this.place('bio_basalt_spire', 168, -242, -0.8, 1.15);
    this.place('bio_basalt_spire', 245, -356, 0.2, 1.45);
    this.place('bio_reactor_core', 214, -312, 0.4, 0.95);
    this.place('bio_reactor_core', 276, -312, -0.4, 0.95);
    this.addCommsTower(245, -350, 64);
    // 6 wide tactical cover points + Citadel perimeter bunkers, blast walls & floodlight masts
    this.place('prop_bunker', 196, -264, 1.2); this.place('prop_bunker', 294, -266, -1.2);
    this.place('prop_blast_wall', 228, -250, 0.2); this.place('prop_blast_wall', 264, -250, -0.2);
    this.place('prop_radar_van', 286, -296, -2.1); this.place('prop_flood_tower', 206, -294, 0.75);
    this.place('prop_flood_tower', 284, -294, -0.75);
    this.place('container', 208, -266, 0.5); this.place('container', 284, -264, -0.6);
    this.place('container', 274, -306, 1.1); this.place('container', 216, -306, -1.1);
    this.place('tank_wreck', 226, -238, 2.5); this.place('mech_wreck', 268, -240, -0.9);
    this.addWindBanner(216, -242, 18, 0.3, 0x6a1410, 0x181416);
    this.addWindBanner(274, -242, 18, -0.3, 0x6a1410, 0x181416);

    // Kessel Refinery: colossal water-pump spires with tank farms and pipe racks (story landmark, visible from the whole valley)
    this.place('lm_spire', -122, 18, 0.3);
    this.place('lm_spire', 118, -76, 1.9);
    this.place('lm_spire', 70, -322, 0.8, 1, false);
    for (const [n, x, z, yaw] of [
      ['lm_tank', -96, 46, 0], ['lm_tank_broken', -102, -8, 1], ['lm_tank', -142, 52, 2], ['lm_piperack', -100, 20, 0.35],
      ['lm_tank', 92, -98, 0], ['lm_tank_broken', 142, -46, 2], ['lm_tank', 96, -44, 1.2], ['lm_piperack', 98, -72, 1.25],
    ] as [KitName, number, number, number][]) this.place(n, x, z, yaw);

    // Clean flank transmission pylons + overhead power cables + subtle wind-torn banners (including Chapter 2 west/east lines)
    const pylons: [number, number][] = [
      [-74, 265], [-82, 155], [-86, 45], [82, 180], [166, 102], [164, -18],
      [-262, -115], [-266, 48], [-115, 190], [182, -88], [268, -204],
    ];
    for (const [px, pz] of pylons) this.place('pylon_tower', px, pz, 0.15, 1, true);
    this.addPowerCables([
      [new THREE.Vector3(-74, 0, 265), new THREE.Vector3(-82, 0, 155)],
      [new THREE.Vector3(-82, 0, 155), new THREE.Vector3(-86, 0, 45)],
      [new THREE.Vector3(82, 0, 180), new THREE.Vector3(166, 102, 0).set(166, 0, 102)],
      [new THREE.Vector3(166, 0, 102), new THREE.Vector3(164, 0, -18)],
      [new THREE.Vector3(164, 0, -18), new THREE.Vector3(182, 0, -88)],
      [new THREE.Vector3(182, 0, -88), new THREE.Vector3(268, 0, -204)],
      [new THREE.Vector3(-262, 0, -115), new THREE.Vector3(-266, 0, 48)],
      [new THREE.Vector3(-266, 0, 48), new THREE.Vector3(-115, 0, 190)],
    ]);

    // Subtle faction banners on flank poles
    this.addWindBanner(-18, 224, 15, 0.3, 0x52563c, 0xc88a28);
    this.addWindBanner(18, 224, 15, -0.3, 0x52563c, 0xc88a28);
    this.addWindBanner(84, 96, 16, 0.6, 0x621814, 0x1c181a);
    this.addWindBanner(130, 58, 16, -0.8, 0x621814, 0x1c181a);

    // Distant architectural skyline ring: deeply anchored & slope-checked so ZERO buildings ever float on hillsides!
    const skylineKinds: PropName[] = ['bld_tower_c', 'bld_block_c', 'bio_basalt_spire', 'lm_spire'];
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2 + R() * 0.12;
      const d = 465 + R() * 55;
      const sx = Math.cos(a) * d, sz = Math.sin(a) * d;
      // Keep direct south highway drop vista clean behind (0, 290) and skip steep mountain cliffs
      if (Math.abs(sx) < 95 && sz > 320) continue;
      const slx = Math.abs(heightAt(sx + 14, sz) - heightAt(sx - 14, sz));
      const slz = Math.abs(heightAt(sx, sz + 14) - heightAt(sx, sz - 14));
      if (Math.max(slx, slz) > 10) continue;
      // Match outer silhouette to quadrant biome (basalt monoliths in north-east, spires & towers elsewhere)
      const kind = (sx > 60 && sz < -80) ? 'bio_basalt_spire' : skylineKinds[i % skylineKinds.length];
      const sc = kind === 'lm_spire' ? 1.25 : 1.15 + R() * 0.5;
      this.place(kind, sx, sz, Math.atan2(-sx, -sz) + (R() - 0.5) * 0.7, sc, false, 0x7b756e, 22.0, false);
    }

    // Flush all queued props into batched InstancedMeshes & build fast spatial collider hash!
    this.flush();
    this.buildGrid();

    // Grounded wreck fires (small, crisp, atmospheric — never blinding)
    const fires: [number, number, number][] = [[-24, 245, 0.85], [26, 200, 0.8], [38, 20, 0.9], [-32, -15, 0.85], [4, -172, 0.9], [54, -165, 1.0],
      [74, 58, 0.85], [132, 42, 0.9],
      [-164, -196, 0.9], [-246, -34, 0.9], [-148, 184, 1.0], [228, -122, 0.9], [226, -238, 1.0], [268, -240, 1.0],
      [11, 238, 0.5], [-13, 192, 0.55], [14, 122, 0.5], [-12, 82, 0.5], [18, -12, 0.55], [-16, -88, 0.5], [-34, -40, 0.7], [-16, -150, 0.7]];
    fires.forEach(([x, z, s], i) => this.fx.addFire(new THREE.Vector3(x, heightAt(x, z) + 1.0, z), s, Infinity, i < 4));

    // Distant horizon smoke plumes ONLY on the outer valley rim (never blocking street combat!)
    const columns: [number, number, number][] = [[-330, 80, 2.0], [340, -50, 2.1], [-220, -390, 2.2], [320, -370, 2.2], [310, 220, 1.8], [-320, -240, 2.0]];
    for (const [x, z, s] of columns) this.fx.addSmokeColumn(new THREE.Vector3(x, heightAt(x, z), z), s);

    // Holographic objective marker (ground rings + soft column; the HUD draws the screen-space marker)
    this.objective = createObjectiveMarker();
    const wp = this.objective.group;
    this.waypointMesh = wp;
    this.group.add(wp);
  }

  update(t: number, waypoint: THREE.Vector3 | null, camPos?: THREE.Vector3) {
    // Blink aviation beacons on comms towers & animate wind-torn banners
    const pulse = Math.sin(t * 3.2) > 0.35 ? 3.8 : 0.35;
    for (const m of this.beacons) m.color.setRGB(1.0 * pulse, 0.15 * pulse, 0.08 * pulse);
    for (const bm of this.bannerMats) bm.uniforms.uTime.value = t;
    if (this.waypointMesh) {
      this.waypointMesh.visible = !!waypoint;
      if (waypoint) {
        this.waypointMesh.position.set(waypoint.x, heightAt(waypoint.x, waypoint.z) + 0.35, waypoint.z);
        if (camPos) this.objective?.update(t, camPos);
      }
    }
  }

  resolve(p: THREE.Vector3, r: number, heightAbove = 0) {
    let hit = false;
    const list = this.grid.get(this.cellKey(Math.floor(p.x / Level.CELL), Math.floor(p.z / Level.CELL)));
    if (!list) return false;
    for (const c of list) {
      if (p.y + heightAbove < c.base || p.y > c.top) continue;
      const dx = p.x - c.x, dz = p.z - c.z;
      const lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c;
      const qx = THREE.MathUtils.clamp(lx, -c.hx, c.hx), qz = THREE.MathUtils.clamp(lz, -c.hz, c.hz);
      let ex = lx - qx, ez = lz - qz;
      const d2 = ex * ex + ez * ez;
      if (d2 > r * r) continue;
      hit = true;
      let d = Math.sqrt(d2);
      if (d < 1e-4) {
        const px = c.hx - Math.abs(lx), pz = c.hz - Math.abs(lz);
        if (px < pz) { ex = Math.sign(lx) || 1; ez = 0; } else { ez = Math.sign(lz) || 1; ex = 0; }
        const push = (px < pz ? px : pz) + r;
        p.x += (ex * c.c + ez * c.s) * push; p.z += (-ex * c.s + ez * c.c) * push;
        continue;
      }
      const push = r - d; ex /= d; ez /= d;
      p.x += (ex * c.c + ez * c.s) * push; p.z += (-ex * c.s + ez * c.c) * push;
    }
    return hit;
  }

  inside(p: THREE.Vector3) {
    const list = this.grid.get(this.cellKey(Math.floor(p.x / Level.CELL), Math.floor(p.z / Level.CELL)));
    if (!list) return false;
    for (const c of list) {
      if (p.y < c.base || p.y > c.top) continue;
      const dx = p.x - c.x, dz = p.z - c.z;
      const lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c;
      if (Math.abs(lx) < c.hx && Math.abs(lz) < c.hz) return true;
    }
    return false;
  }
}
