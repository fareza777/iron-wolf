import * as THREE from 'three';
import type { Assets, ModelName } from '../core/assets';
import type { Effects } from '../vfx/effects';
import { heightAt, ROAD } from './terrain';
import { rng } from '../core/noise';

export interface Collider { x: number; z: number; hx: number; hz: number; c: number; s: number; top: number; base: number }

// target size (meters) of the largest horizontal extent, or height when `byHeight`
const SIZES: Partial<Record<ModelName, { size: number; byHeight?: boolean; sink?: number }>> = {
  ruin_building: { size: 24, byHeight: true, sink: 0.6 },
  factory_ruin: { size: 48, sink: 0.5 },
  highway_ruin: { size: 34, sink: 0.4 },
  container: { size: 12 },
  wrecked_car: { size: 4.6 },
  jersey_barrier: { size: 3.4 },
  sandbags: { size: 4.2 },
  mech_wreck: { size: 11, sink: 0.6 },
  tank_wreck: { size: 9.5, sink: 0.3 },
};

/** Tripo leaves texels it never saw (roofs, undersides) flat white with black seams; paint them as grimy concrete. */
export function repairTripoTexture(mat: THREE.MeshStandardMaterial, mode: 'prop' | 'mech' = 'prop') {
  mat.customProgramCacheKey = () => 'tripo-' + mode;
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', /* glsl */ `
      #ifdef USE_MAP
        vec4 sampledDiffuseColor = texture2D(map, vMapUv);
        float tl = dot(sampledDiffuseColor.rgb, vec3(0.333));
        float tsat = max(sampledDiffuseColor.r, max(sampledDiffuseColor.g, sampledDiffuseColor.b)) - min(sampledDiffuseColor.r, min(sampledDiffuseColor.g, sampledDiffuseColor.b));
        float bad = max(smoothstep(${mode === 'prop' ? '0.42, 0.75' : '0.7, 0.92'}, tl) * 0.9, ${mode === 'prop' ? '1.0 - smoothstep(0.002, 0.008, tl)' : '0.0'}) * (1.0 - smoothstep(0.06, 0.2, tsat / max(tl, 0.05)));
        float gn = fract(sin(dot(floor(vMapUv * 512.0), vec2(12.9898, 78.233))) * 43758.5453);
        vec3 grime = vec3(0.3, 0.28, 0.25) * (0.7 + 0.4 * gn);
        sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, grime, bad);
        diffuseColor *= sampledDiffuseColor;
      #endif`);
    if (mode === 'mech') sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      float rimF = pow(1.0 - clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0), 3.0);
      totalEmissiveRadiance += vec3(1.0, 0.62, 0.32) * rimF * 0.35;`);
  };
}

const TINT: Partial<Record<ModelName, number>> = {
  ruin_building: 0x8a8278, factory_ruin: 0xa09486, highway_ruin: 0x948b80, container: 0xb0a090, jersey_barrier: 0xa8a090, sandbags: 0xb0a594, wrecked_car: 0xc0b0a0,
};

const tmpBox = new THREE.Box3(), tmpSize = new THREE.Vector3(), tmpCenter = new THREE.Vector3();

export class Level {
  readonly group = new THREE.Group();
  readonly colliders: Collider[] = [];
  private prefab = new Map<string, { obj: THREE.Object3D; scale: number; size: THREE.Vector3; center: THREE.Vector3 }>();

  constructor(private assets: Assets, private fx: Effects) {}

  private getPrefab(name: ModelName) {
    let p = this.prefab.get(name);
    if (p) return p;
    const g = this.assets.get(name);
    if (!g) return undefined;
    const obj = g.scene;
    tmpBox.setFromObject(obj); tmpBox.getSize(tmpSize); tmpBox.getCenter(tmpCenter);
    const cfg = SIZES[name] ?? { size: 5 };
    const ref = cfg.byHeight ? tmpSize.y : Math.max(tmpSize.x, tmpSize.z);
    p = { obj, scale: cfg.size / ref, size: tmpSize.clone(), center: tmpCenter.clone() };
    this.prefab.set(name, p);
    return p;
  }

  place(name: ModelName, x: number, z: number, yaw: number, scaleMul = 1, collide = true) {
    const p = this.getPrefab(name);
    if (!p) return undefined;
    const o = p.obj.clone();
    if (TINT[name] && !p.obj.userData.tinted) {
      p.obj.userData.tinted = true;
      p.obj.traverse((m) => { const mat = (m as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined; if (mat?.color) { mat.color.multiply(new THREE.Color(TINT[name]!)); mat.envMapIntensity = 0.5; mat.metalness = Math.min(mat.metalness, 0.3); mat.roughness = Math.max(mat.roughness, 0.85); repairTripoTexture(mat); } });
    }
    const s = p.scale * scaleMul;
    o.scale.setScalar(s);
    // pivot at bottom-center
    o.position.set(-p.center.x * s, -(p.center.y - p.size.y / 2) * s, -p.center.z * s);
    const holder = new THREE.Group();
    holder.add(o);
    const hx = (p.size.x * s) / 2, hz = (p.size.z * s) / 2;
    // sample ground under the footprint so props sit on slopes
    let gh = Infinity;
    for (const [dx, dz] of [[0, 0], [hx, hz], [-hx, hz], [hx, -hz], [-hx, -hz]]) {
      const c = Math.cos(yaw), sn = Math.sin(yaw);
      gh = Math.min(gh, heightAt(x + dx * c + dz * sn, z - dx * sn + dz * c));
    }
    const sink = (SIZES[name]?.sink ?? 0.1);
    holder.position.set(x, gh - sink, z);
    holder.rotation.y = yaw;
    this.group.add(holder);
    if (collide) this.colliders.push({ x, z, hx: hx * 0.92, hz: hz * 0.92, c: Math.cos(yaw), s: Math.sin(yaw), top: gh + p.size.y * s, base: gh });
    return holder;
  }

  build() {
    const R = rng(1337);
    const roadAt = (t: number) => {
      const f = t * (ROAD.length - 1), i = Math.min(ROAD.length - 2, Math.floor(f)), k = f - i;
      const [ax, az] = ROAD[i], [bx, bz] = ROAD[i + 1];
      return { x: ax + (bx - ax) * k, z: az + (bz - az) * k, yaw: Math.atan2(bx - ax, bz - az) };
    };
    // City blocks flanking the road
    for (let t = 0.12; t < 0.86; t += 0.035) {
      const r = roadAt(t);
      for (const side of [-1, 1]) {
        if (R() < 0.3) continue;
        const off = 26 + R() * 22;
        const nx = Math.cos(r.yaw) * side, nz = -Math.sin(r.yaw) * side;
        const x = r.x + nx * off, z = r.z + nz * off;
        if (z < -170 && z > -270 && x > -10) continue; // keep boss plaza open
        this.place('ruin_building', x, z, r.yaw + (R() < 0.5 ? 0 : Math.PI / 2) + (R() - 0.5) * 0.2, 0.8 + R() * 0.5);
      }
    }
    // Road clutter: cars, barriers, containers
    for (let t = 0.05; t < 0.95; t += 0.018) {
      const r = roadAt(t);
      const roll = R();
      const side = R() < 0.5 ? -1 : 1;
      const off = (4 + R() * 8) * side;
      const x = r.x + Math.cos(r.yaw) * off, z = r.z - Math.sin(r.yaw) * off;
      if (roll < 0.35) this.place('wrecked_car', x, z, r.yaw + (R() - 0.5) * 1.2);
      else if (roll < 0.55) { for (let k = 0; k < 3; k++) this.place('jersey_barrier', x + Math.sin(r.yaw) * k * 3.4, z + Math.cos(r.yaw) * k * 3.4, r.yaw + (R() - 0.5) * 0.3); }
      else if (roll < 0.68) this.place('container', x + side * 6, z, r.yaw + (R() - 0.5) * 0.5);
    }
    // Hand-placed set pieces
    const set: [ModelName, number, number, number, number?][] = [
      ['highway_ruin', 30, 160, 0.4], ['highway_ruin', -32, 95, 2.6, 1.1],
      ['mech_wreck', -22, 205, 1.2], ['tank_wreck', 26, 182, -0.6], ['tank_wreck', -38, 30, 2.2],
      ['mech_wreck', 50, -30, 0.3], ['container', -28, 140, 0.2], ['container', -26, 152, 0.25], ['container', -27, 146, 0.2, 1],
      ['sandbags', -8, 128, 0], ['sandbags', 8, 126, 0.3], ['sandbags', -12, 118, -0.4], ['sandbags', 14, 116, 0.5],
      ['factory_ruin', 75, -235, -0.3], ['factory_ruin', -40, -290, 0.9, 0.9], ['highway_ruin', -20, -195, 1.9, 1.2],
      ['tank_wreck', 10, -175, 2.8], ['mech_wreck', 52, -175, -1.1], ['container', -12, -230, 1.3], ['container', -6, -238, 1.25],
      ['factory_ruin', -70, -60, 1.6, 0.8],
    ];
    for (const [n, x, z, yaw, s] of set) this.place(n, x, z, yaw, s ?? 1);

    // Distant skyline on the hills (no collision)
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2 + R() * 0.15;
      const d = 360 + R() * 140;
      this.place('ruin_building', Math.cos(a) * d, Math.sin(a) * d, R() * Math.PI, 1.3 + R() * 0.9, false);
    }

    // Atmosphere: burning wrecks, big smoke columns on the horizon, embers
    const fires: [number, number, number][] = [[-22, 205, 1.2], [26, 182, 1], [-38, 30, 1.1], [50, -30, 1.3], [10, -175, 1.2], [52, -175, 1.4], [-30, 142, 0.8]];
    fires.forEach(([x, z, s], i) => this.fx.addFire(new THREE.Vector3(x, heightAt(x, z) + 1.5, z), s, Infinity, i < 4));
    const columns: [number, number, number][] = [[-180, 60, 2.2], [210, -40, 2.6], [-120, -260, 2.4], [160, 220, 1.8], [-240, 240, 2], [90, -360, 2.8], [260, 120, 2]];
    for (const [x, z, s] of columns) { this.fx.addSmokeColumn(new THREE.Vector3(x, heightAt(x, z), z), s); this.fx.addFire(new THREE.Vector3(x, heightAt(x, z) + 1, z), s * 1.6); }
  }

  /** Push a circle (x,z,r) out of colliders. Returns true if it collided. */
  resolve(p: THREE.Vector3, r: number, heightAbove = 0) {
    let hit = false;
    for (const c of this.colliders) {
      if (p.y + heightAbove < c.base || p.y > c.top) continue;
      const dx = p.x - c.x, dz = p.z - c.z;
      const lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c;
      const qx = THREE.MathUtils.clamp(lx, -c.hx, c.hx), qz = THREE.MathUtils.clamp(lz, -c.hz, c.hz);
      let ex = lx - qx, ez = lz - qz;
      const d2 = ex * ex + ez * ez;
      if (d2 > r * r) continue;
      hit = true;
      let d = Math.sqrt(d2);
      if (d < 1e-4) { // inside: push along smallest axis
        const px = c.hx - Math.abs(lx), pz = c.hz - Math.abs(lz);
        if (px < pz) { ex = Math.sign(lx) || 1; ez = 0; d = 0; } else { ez = Math.sign(lz) || 1; ex = 0; d = 0; }
        const push = (px < pz ? px : pz) + r;
        const wx = ex * c.c + ez * c.s, wz = -ex * c.s + ez * c.c;
        p.x += wx * push; p.z += wz * push;
        continue;
      }
      const push = r - d;
      ex /= d; ez /= d;
      p.x += (ex * c.c + ez * c.s) * push; p.z += (-ex * c.s + ez * c.c) * push;
    }
    return hit;
  }

  /** True if point is inside any collider volume. */
  inside(p: THREE.Vector3) {
    for (const c of this.colliders) {
      if (p.y < c.base || p.y > c.top) continue;
      const dx = p.x - c.x, dz = p.z - c.z;
      const lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c;
      if (Math.abs(lx) < c.hx && Math.abs(lz) < c.hz) return true;
    }
    return false;
  }
}
